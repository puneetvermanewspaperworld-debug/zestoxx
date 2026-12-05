import type { OrderLogEntry } from "./types";
import { displayName } from "./contract";
import { estimateTradeCharges } from "./journal-charges";

/**
 * The trade journal: the account's filled orders grouped into trades, with the numbers a trader reviews them by.
 *
 * A trade is one round trip in one instrument: it opens with the buy that takes the quantity from nothing to something, and closes with the sell
 * that takes it back to nothing. Buys and sells in between (adding to it, taking part off) belong to it. Profit is realised against the average
 * cost the account holds, the way the engine itself prices a sale, so a trade's profit is the sum of its sells' (price - average cost) x quantity.
 * A position still open is a trade with `status: "open"`: it can carry notes and tags, but it is not in any statistic.
 *
 * The account keeps only its latest ORDER_LOG_LIMIT orders (lib/orders.ts). A sell whose buy is older than that cannot be priced, so it is left out and counted
 * (`unpriced`), never guessed at. Nothing is estimated except the charges, and those are labelled (lib/journal-charges.ts).
 */

export interface Trade {
  /** stable across reloads (order ids are not): symbol | entry date | entry time | first quantity */
  key: string;
  symbol: string;
  /** a contract's label, else the symbol */
  name: string;
  status: "open" | "closed";
  entryDate: string | null;
  entryTime: string;
  /** the date of the last sell (closed trades) */
  exitDate: string | null;
  /** the quantity bought in total */
  qty: number;
  /** the quantity sold so far */
  soldQty: number;
  /** weighted average of the buys */
  avgEntry: number;
  /** weighted average of the sells, null while nothing is sold */
  avgExit: number | null;
  /** realised so far (the final profit once closed) */
  pnl: number;
  /** pnl as a percentage of what the sold quantity cost; null while nothing is sold */
  pnlPct: number | null;
  buyValue: number;
  sellValue: number;
  buyOrders: number;
  sellOrders: number;
  /** the distinct days it sold on (the depository charge is per scrip per selling day) */
  sellDays: number;
  /** some fill was a GTT or stop-loss filled from candles on a later visit */
  simulated: boolean;
  /** the order the trade closed in: later trades have a bigger number (open trades: -1) */
  seq: number;
}

export interface BuiltTrades {
  /** open trades first, then closed ones, newest first */
  trades: Trade[];
  /** sells (or the part of a sell) with no buy in the history kept: left out */
  unpriced: number;
  /** filled orders read */
  fills: number;
}

const EPS = 1e-9;
const isFilled = (o: OrderLogEntry): boolean => o.status === undefined || o.status === "filled";

interface Run {
  key: string;
  symbol: string;
  entryDate: string | null;
  entryTime: string;
  qty: number;
  buyValue: number;
  buyOrders: number;
  soldQty: number;
  sellValue: number;
  costSold: number;
  pnl: number;
  sellOrders: number;
  sellDays: Set<string>;
  lastSellDate: string | null;
  simulated: boolean;
}

/** `log` is the account's order log, newest first, as the app keeps it. */
export function buildTrades(log: OrderLogEntry[]): BuiltTrades {
  const fills = log.filter(isFilled).reverse(); // oldest first
  const state = new Map<string, { qty: number; avg: number; run: Run | null }>();
  const keys = new Map<string, number>();
  const closed: { run: Run; seq: number }[] = [];
  let unpriced = 0;

  fills.forEach((o, i) => {
    const s = state.get(o.symbol) ?? { qty: 0, avg: 0, run: null };
    state.set(o.symbol, s);
    if (o.side === "buy") {
      if (!s.run) {
        const base = `${o.symbol}|${o.date ?? ""}|${o.time}|${o.qty}`;
        const n = (keys.get(base) ?? 0) + 1;
        keys.set(base, n);
        s.run = { key: n === 1 ? base : `${base}#${n}`, symbol: o.symbol, entryDate: o.date ?? null, entryTime: o.time, qty: 0, buyValue: 0, buyOrders: 0, soldQty: 0, sellValue: 0, costSold: 0, pnl: 0, sellOrders: 0, sellDays: new Set(), lastSellDate: null, simulated: false };
      }
      s.avg = (s.qty * s.avg + o.qty * o.price) / (s.qty + o.qty);
      s.qty += o.qty;
      s.run.qty += o.qty;
      s.run.buyValue += o.qty * o.price;
      s.run.buyOrders += 1;
      if (o.simulated) s.run.simulated = true;
    } else {
      const sold = Math.min(o.qty, s.qty);
      if (o.qty - sold > EPS) unpriced += 1; // part (or all) of this sale has no buy in the history kept
      if (sold <= EPS || !s.run) return;
      const r = s.run;
      r.soldQty += sold;
      r.sellValue += sold * o.price;
      r.costSold += sold * s.avg;
      r.pnl += (o.price - s.avg) * sold;
      r.sellOrders += 1;
      r.sellDays.add(o.date ?? `#${i}`); // a fill with no date counts as a day of its own
      r.lastSellDate = o.date ?? r.lastSellDate;
      if (o.simulated) r.simulated = true;
      s.qty -= sold;
      if (s.qty <= EPS) {
        s.qty = 0;
        s.avg = 0;
        closed.push({ run: r, seq: i });
        s.run = null;
      }
    }
  });

  const toTrade = (r: Run, status: "open" | "closed", seq: number): Trade => ({
    key: r.key,
    symbol: r.symbol,
    name: displayName(r.symbol),
    status,
    entryDate: r.entryDate,
    entryTime: r.entryTime,
    exitDate: status === "closed" ? r.lastSellDate : null,
    qty: r.qty,
    soldQty: r.soldQty,
    avgEntry: r.buyValue / r.qty,
    avgExit: r.soldQty > 0 ? r.sellValue / r.soldQty : null,
    pnl: r.pnl,
    pnlPct: r.costSold > 0 ? (r.pnl / r.costSold) * 100 : null,
    buyValue: r.buyValue,
    sellValue: r.sellValue,
    buyOrders: r.buyOrders,
    sellOrders: r.sellOrders,
    sellDays: r.sellDays.size,
    simulated: r.simulated,
    seq,
  });
  const open = [...state.values()].flatMap((s) => (s.run ? [toTrade(s.run, "open", -1)] : []));
  const done = closed.map((c) => toTrade(c.run, "closed", c.seq));
  return { trades: [...open.reverse(), ...done.reverse()], unpriced, fills: fills.length };
}

/* ------------------------------------------------------------- statistics -- */

export interface Stats {
  closed: number;
  wins: number;
  losses: number;
  /** closed at no profit and no loss */
  flat: number;
  winRate: number | null;
  /** the average profit of a winning trade, and the average loss of a losing one (a positive number) */
  avgWin: number | null;
  avgLoss: number | null;
  /** average win / average loss */
  payoff: number | null;
  /** what a trade makes on average: win rate x average win - loss rate x average loss */
  expectancy: number | null;
  totalPnl: number;
  best: number | null;
  worst: number | null;
  /** the biggest fall of the running total of closed-trade profit from its highest point so far (the run starts at 0), in rupees */
  maxDrawdown: number;
  /** estimated charges on the closed trades that have an estimate, and how many closed trades have none */
  charges: number;
  unestimated: number;
}

const isFlat = (pnl: number): boolean => Math.abs(pnl) < 0.005;

/** Statistics over the closed trades of `trades` (open ones are ignored). `brokerage` is rupees per order, for the charge estimate. */
export function computeStats(trades: Trade[], brokerage = 0): Stats {
  const closed = trades.filter((t) => t.status === "closed").sort((a, b) => a.seq - b.seq);
  const wins = closed.filter((t) => !isFlat(t.pnl) && t.pnl > 0);
  const losses = closed.filter((t) => !isFlat(t.pnl) && t.pnl < 0);
  const n = closed.length;
  const sum = (xs: Trade[]) => xs.reduce((a, t) => a + t.pnl, 0);
  const avgWin = wins.length ? sum(wins) / wins.length : null;
  const avgLoss = losses.length ? -sum(losses) / losses.length : null;
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const t of closed) {
    equity += t.pnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  let charges = 0;
  let unestimated = 0;
  for (const t of closed) {
    const c = estimateTradeCharges(t, brokerage);
    if (c === null) unestimated += 1;
    else charges += c;
  }
  return {
    closed: n,
    wins: wins.length,
    losses: losses.length,
    flat: n - wins.length - losses.length,
    winRate: n ? wins.length / n : null,
    avgWin,
    avgLoss,
    payoff: avgWin !== null && avgLoss !== null && avgLoss > 0 ? avgWin / avgLoss : null,
    expectancy: n ? ((wins.length / n) * (avgWin ?? 0)) - ((losses.length / n) * (avgLoss ?? 0)) : null,
    totalPnl: sum(closed),
    best: n ? Math.max(...closed.map((t) => t.pnl)) : null,
    worst: n ? Math.min(...closed.map((t) => t.pnl)) : null,
    maxDrawdown,
    charges,
    unestimated,
  };
}

/* ------------------------------------------------------ notes and tags ---- */

export interface JournalEntry {
  note?: string;
  tags?: string[];
  /** epoch ms it was last written: the oldest is dropped when the journal is full */
  at?: number;
}
export type Journal = Record<string, JournalEntry>;

export const JOURNAL_MAX_ENTRIES = 300;
export const JOURNAL_MAX_NOTE = 500;
export const JOURNAL_MAX_TAGS = 5;
export const JOURNAL_MAX_TAG_LENGTH = 24;
const MAX_KEY = 120;

/** A tag as stored: trimmed, lower case, single spaces, no commas or control characters, at most 24 characters. Empty when nothing is left. */
export function normTag(raw: string): string {
  return raw.replace(/[\u0000-\u001f,]/g, " ").replace(/\s+/g, " ").trim().toLowerCase().slice(0, JOURNAL_MAX_TAG_LENGTH).trim();
}

/** The journal column as a clean map: bad keys, empty entries and overlong text are dropped, and only the newest JOURNAL_MAX_ENTRIES are kept. */
export function journalMap(raw: unknown): Journal {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const rows: [string, JournalEntry][] = [];
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || key.length > MAX_KEY || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const e = v as Record<string, unknown>;
    const note = typeof e.note === "string" ? e.note.slice(0, JOURNAL_MAX_NOTE) : "";
    const tags: string[] = [];
    if (Array.isArray(e.tags)) {
      for (const t of e.tags) {
        const tag = typeof t === "string" ? normTag(t) : "";
        if (tag && !tags.includes(tag) && tags.length < JOURNAL_MAX_TAGS) tags.push(tag);
      }
    }
    if (!note.trim() && tags.length === 0) continue;
    const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : 0;
    rows.push([key, { ...(note.trim() ? { note } : {}), ...(tags.length ? { tags } : {}), at }]);
  }
  rows.sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0));
  return Object.fromEntries(rows.slice(0, JOURNAL_MAX_ENTRIES));
}

/** `journal` with one trade's note and tags set (or removed when both are empty), the journal kept within its limit. */
export function withEntry(journal: Journal, key: string, note: string, tags: string[], now: number): Journal {
  const next = { ...journal, [key]: { note, tags, at: now } };
  return journalMap(next);
}

export interface TagStat {
  tag: string;
  trades: number;
  winRate: number;
  pnl: number;
}

/** Profit by tag over the closed trades. A trade with two tags counts under both; one with none is "untagged". Biggest profit first. */
export function tagStats(trades: Trade[], journal: Journal): TagStat[] {
  const by = new Map<string, Trade[]>();
  for (const t of trades) {
    if (t.status !== "closed") continue;
    const tags = journal[t.key]?.tags ?? [];
    for (const tag of tags.length ? tags : ["untagged"]) by.set(tag, [...(by.get(tag) ?? []), t]);
  }
  return [...by.entries()]
    .map(([tag, ts]) => ({ tag, trades: ts.length, winRate: ts.filter((t) => t.pnl > 0 && !isFlat(t.pnl)).length / ts.length, pnl: ts.reduce((a, t) => a + t.pnl, 0) }))
    .sort((a, b) => b.pnl - a.pnl || a.tag.localeCompare(b.tag));
}

/** Every tag in use, most used first. */
export function allTags(journal: Journal): string[] {
  const count = new Map<string, number>();
  for (const e of Object.values(journal)) for (const t of e.tags ?? []) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/* -------------------------------------------------------------------- CSV -- */

/** A cell: text, a number, nothing, or a number already written out ({ num }), which is never touched. */
export type Cell = string | number | null | { num: string };

/** One CSV cell. A text cell that starts with = + - @ (or a tab or return) is prefixed with an apostrophe so a spreadsheet does not run it as a formula. */
export function csvCell(v: Cell): string {
  if (v === null) return "";
  if (typeof v === "object") return v.num;
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const num = (n: number | null, digits = 2): Cell => (n === null ? null : { num: n.toFixed(digits) });

export const CSV_HEADER = ["Symbol", "Status", "Entry date", "Exit date", "Quantity", "Average entry", "Average exit", "P&L (gross)", "P&L %", "Estimated charges", "P&L after estimated charges", "Tags", "Note"];

/** The journal as CSV, one row per trade (open trades with their profit so far). Numbers are plain, in rupees; charges are estimates and blank where there is none. */
export function tradesCsv(trades: Trade[], journal: Journal, brokerage = 0): string {
  const rows = trades.map((t) => {
    const c = t.status === "closed" ? estimateTradeCharges(t, brokerage) : null;
    const e = journal[t.key];
    const cells: Cell[] = [
      t.name,
      t.status,
      t.entryDate,
      t.exitDate,
      t.status === "closed" ? t.soldQty : t.qty,
      num(t.avgEntry),
      num(t.avgExit),
      num(t.pnl),
      num(t.pnlPct),
      num(c),
      num(c === null ? null : t.pnl - c),
      (e?.tags ?? []).join("; "),
      e?.note ?? "",
    ];
    return cells.map(csvCell).join(",");
  });
  return [CSV_HEADER.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
}
