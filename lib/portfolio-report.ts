import type { OrderLogEntry } from "./types";
import { estimateTradeCharges } from "./journal-charges";

/**
 * The numbers behind the Portfolio's two sub-views, from what the app already knows and nothing else.
 *
 *  - Holdings > Analytics: what the settled shares cost and are worth, the profit and loss in total and for the day, each share's part of the
 *    current value, and the biggest gainers and losers. A sector is not shown: the app has no sector data.
 *  - Positions > P&L: today's realised profit (sales made today, priced against the average cost the account held, the same rule the trade
 *    journal uses in lib/journal.ts), the unrealised profit of what is still open, and the estimated charges of today's orders (the journal's
 *    estimator, lib/journal-charges.ts; the paper account itself charges nothing).
 */

export interface HeldRow {
  id: string;
  name: string;
  qty: number;
  avgPrice: number;
  last: number;
  /** the previous close, or null when no feed gave one (the day's change is then not known) */
  prevClose: number | null;
}

export interface Analytics {
  invested: number;
  current: number;
  pnl: number;
  pnlPct: number | null;
  /** the day's profit and loss over the rows that have a previous close, and how many rows that is of how many */
  dayPnl: number | null;
  dayPct: number | null;
  dayRows: number;
  rows: number;
  /** every row's part of the current value, largest first; the parts add up to 100 */
  allocation: { id: string; name: string; value: number; share: number }[];
  /** up to `top` rows with a profit, best first, and up to `top` with a loss, worst first (by per cent of what they cost) */
  gainers: { id: string; name: string; pnl: number; pct: number }[];
  losers: { id: string; name: string; pnl: number; pct: number }[];
}

export function holdingsAnalytics(rows: HeldRow[], top = 3): Analytics {
  const live = rows.filter((r) => r.qty > 0);
  const invested = live.reduce((s, r) => s + r.qty * r.avgPrice, 0);
  const current = live.reduce((s, r) => s + r.qty * r.last, 0);
  const pnl = current - invested;
  const dated = live.filter((r) => r.prevClose != null && r.prevClose > 0);
  const dayPnl = dated.length ? dated.reduce((s, r) => s + (r.last - r.prevClose!) * r.qty, 0) : null;
  const dayBase = dated.reduce((s, r) => s + r.prevClose! * r.qty, 0);
  const withPct = live.filter((r) => r.avgPrice > 0).map((r) => ({ id: r.id, name: r.name, pnl: (r.last - r.avgPrice) * r.qty, pct: ((r.last - r.avgPrice) / r.avgPrice) * 100 }));
  return {
    invested,
    current,
    pnl,
    pnlPct: invested > 0 ? (pnl / invested) * 100 : null,
    dayPnl,
    dayPct: dayPnl !== null && dayBase > 0 ? (dayPnl / dayBase) * 100 : null,
    dayRows: dated.length,
    rows: live.length,
    allocation: live
      .map((r) => ({ id: r.id, name: r.name, value: r.qty * r.last, share: current > 0 ? ((r.qty * r.last) / current) * 100 : 0 }))
      .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)),
    gainers: withPct.filter((r) => r.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, top),
    losers: withPct.filter((r) => r.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, top),
  };
}

export interface OpenPos {
  id: string;
  name: string;
  qty: number;
  avgPrice: number;
  last: number;
}

export interface DayRow {
  id: string;
  name: string;
  /** profit made today on what was sold today (0 when nothing was sold) */
  realised: number;
  /** profit or loss so far on what is still open (0 when it is closed) */
  unrealised: number;
  qty: number;
  /** estimated charges of today's orders in it, or null when the app makes no estimate for the instrument */
  charges: number | null;
}

export interface DayReport {
  rows: DayRow[];
  realised: number;
  unrealised: number;
  /** realised + unrealised, before charges */
  net: number;
  /** the estimates added up, and how many rows have none */
  charges: number;
  unestimated: number;
  /** net less the estimated charges */
  afterCharges: number;
}

/**
 * Today's realised and unrealised profit per position. `log` is the order log as the app keeps it (newest first), `open` the open positions at
 * the latest price, `today` the IST date. A sale of a symbol bought before the log's limit is left out (it cannot be priced), as in the journal.
 */
export function dayReport(log: OrderLogEntry[], open: OpenPos[], today: string, brokerage = 0, nameOf: (id: string) => string = (id) => id): DayReport {
  const fills = log.filter((o) => o.status === undefined || o.status === "filled").reverse(); // oldest first
  const state = new Map<string, { qty: number; avg: number }>();
  const day = new Map<string, { realised: number; buyValue: number; sellValue: number; buys: number; sells: number }>();
  for (const o of fills) {
    const s = state.get(o.symbol) ?? { qty: 0, avg: 0 };
    state.set(o.symbol, s);
    const d = day.get(o.symbol) ?? { realised: 0, buyValue: 0, sellValue: 0, buys: 0, sells: 0 };
    const todays = o.date === today;
    if (o.side === "buy") {
      s.avg = (s.qty * s.avg + o.qty * o.price) / (s.qty + o.qty);
      s.qty += o.qty;
      if (todays) {
        d.buyValue += o.qty * o.price;
        d.buys += 1;
        day.set(o.symbol, d);
      }
    } else {
      const sold = Math.min(o.qty, s.qty);
      if (sold > 0) {
        if (todays) {
          d.realised += (o.price - s.avg) * sold;
          d.sellValue += sold * o.price;
          d.sells += 1;
          day.set(o.symbol, d);
        }
        s.qty -= sold;
        if (s.qty <= 1e-9) {
          s.qty = 0;
          s.avg = 0;
        }
      }
    }
  }
  const ids = new Set<string>([...open.map((p) => p.id), ...[...day.entries()].filter(([, d]) => d.sells > 0).map(([id]) => id)]);

  const rows: DayRow[] = [...ids].map((id) => {
    const p = open.find((x) => x.id === id);
    const d = day.get(id);
    const charges = d && (d.buys > 0 || d.sells > 0) ? estimateTradeCharges({ symbol: id, buyValue: d.buyValue, sellValue: d.sellValue, buyOrders: d.buys, sellOrders: d.sells, sellDays: d.sells > 0 ? 1 : 0 }, brokerage) : 0;
    return { id, name: nameOf(id), realised: d?.realised ?? 0, unrealised: p ? (p.last - p.avgPrice) * p.qty : 0, qty: p?.qty ?? 0, charges };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const realised = rows.reduce((s, r) => s + r.realised, 0);
  const unrealised = rows.reduce((s, r) => s + r.unrealised, 0);
  const charges = rows.reduce((s, r) => s + (r.charges ?? 0), 0);
  return { rows, realised, unrealised, net: realised + unrealised, charges, unestimated: rows.filter((r) => r.charges === null).length, afterCharges: realised + unrealised - charges };
}
