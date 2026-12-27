import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { journalMap, type Journal } from "@/lib/journal";
import type { StopTrail } from "@/lib/types";
import { parseTrail, validTrail } from "@/lib/trailing-stop";
import { MAX_SIPS, ORDER_LOG_LIMIT, type OrderStatus, type OrderType, type SipFrequency, type SipStatus } from "@/lib/orders";
import { MAX_LISTS, MAX_SYMBOLS_PER_LIST, PRIMARY_LIST, isWatchSymbol, type CustomList } from "@/lib/watchlists";

/**
 * The single blob the terminal reads/writes through `storage` (was one localStorage
 * key: "zestoxx:portfolio"). `loadPortfolio` reassembles it from the relational tables;
 * `savePortfolio` decomposes it back. Keeping this shape identical is what lets the
 * React components stay untouched.
 */
/** A saved portfolio over this size is refused: guests write their own, so it has to be bounded. */
export const MAX_BODY_BYTES = 1_000_000;
const MAX_HOLDINGS = 500;
const MAX_ALERTS = 200;
const MAX_WATCHLIST = 500;
const MAX_NOTES = 100;
const MAX_OPEN_GTT = 20;
const MAX_NOTE_LENGTH = 500;

export interface PortfolioBlob {
  watchlist: string[];
  /** custom watchlists beside the primary one; absent in blobs saved before they existed */
  lists?: CustomList[];
  cash: number;
  holdings: Record<string, { qty: number; avgPrice: number }>;
  orderLog: {
    id: string;
    symbol: string;
    side: "buy" | "sell";
    qty: number;
    price: number;
    mode: "market" | "limit";
    time: string;
    /** the three below are absent in blobs saved before order types existed */
    orderType?: OrderType;
    status?: OrderStatus;
    expiryDate?: string;
    /** YYYY-MM-DD (IST) it was filled; absent in blobs saved before dates were kept */
    date?: string;
    /** a GTT filled from candles on a later visit */
    simulated?: boolean;
    /** why the engine cancelled it */
    reason?: string;
  }[];
  /** resting LIMIT / GTD / GTT orders */
  openOrders?: {
    symbol: string;
    side: "buy" | "sell";
    qty: number;
    limitPrice: number;
    time: string;
    orderType: "LIMIT" | "GTD" | "GTT";
    placedDate: string;
    expiryDate?: string;
    /** GTT: which way the price has to cross limitPrice (the trigger), and when the order was placed (epoch ms) */
    trigger?: "above" | "below";
    placedAtMs?: number;
    /** a stop-loss with a limit (SL), a pair id shared by a stop-loss and a target, and when a stop-loss limit began to wait */
    stopLimit?: number;
    pairId?: string;
    workingSince?: number;
    /** a trailing stop-loss (lib/trailing-stop.ts), saved as JSON text */
    trail?: StopTrail;
  }[];
  /** the guest's notes on symbols */
  notes?: Record<string, string>;
  /** the guest's notes and tags on their trades (lib/journal.ts), by trade key */
  journal?: Journal;
  sips?: {
    symbol: string;
    amount: number;
    frequency: SipFrequency;
    nextDate: string;
    anchorDay: number;
    status: SipStatus;
    installments: number;
    createdAt: string;
  }[];
  alerts: {
    id: string;
    symbol: string;
    condition: "above" | "below";
    target: number;
    createdAt: string;
  }[];
}

/** The notes column as a clean { symbol: text } map: anything else in it is dropped. */
export function noteMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_NOTES) break;
    if (typeof v === "string" && v.trim() && isWatchSymbol(k)) out[k] = v.slice(0, MAX_NOTE_LENGTH);
  }
  return out;
}

/** Returns null when the user has never saved anything, so the client keeps its defaults. */
export async function loadPortfolio(userId: string): Promise<PortfolioBlob | null> {
  const [user, watchlist, holdings, orders, openRows, alerts, sips] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.watchlist.findMany({ where: { userId }, orderBy: { position: "asc" } }),
    prisma.holding.findMany({ where: { userId } }),
    // the resting orders and the history are read separately, so a resting order never takes a place in the history's limit
    prisma.order.findMany({ where: { userId, status: { not: "open" } }, orderBy: { placedAt: "desc" }, take: ORDER_LOG_LIMIT }),
    prisma.order.findMany({ where: { userId, status: "open" }, orderBy: { placedAt: "desc" } }),
    prisma.alert.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
    prisma.sip.findMany({ where: { userId }, orderBy: { position: "asc" } }),
  ]);

  if (!user) return null;
  const notes = noteMap(user.notes);
  const journal = journalMap(user.journal);
  const isEmpty =
    Object.keys(notes).length === 0 &&
    Object.keys(journal).length === 0 &&
    watchlist.length === 0 &&
    holdings.length === 0 &&
    orders.length === 0 &&
    openRows.length === 0 &&
    sips.length === 0 &&
    alerts.length === 0;
  if (isEmpty) return null;

  const primary = watchlist.filter((w) => w.listName === PRIMARY_LIST);
  const custom = new Map<string, string[]>();
  for (const w of watchlist) {
    if (w.listName === PRIMARY_LIST) continue;
    // The "" row only records that an (empty) list exists.
    custom.set(w.listName, w.symbol ? [...(custom.get(w.listName) ?? []), w.symbol] : custom.get(w.listName) ?? []);
  }

  return {
    watchlist: primary.map((w) => w.symbol),
    lists: [...custom].map(([name, symbols]) => ({ name, symbols })),
    cash: user.cash,
    holdings: Object.fromEntries(
      holdings.map((h) => [h.symbol, { qty: h.qty, avgPrice: h.avgPrice }])
    ),
    orderLog: orders
      .map((o) => ({
        id: o.id,
        symbol: o.symbol,
        side: o.side as "buy" | "sell",
        qty: o.qty,
        // a cancelled/expired order has no fill price — show the limit it never reached
        price: o.price ?? o.limitPrice ?? 0,
        mode: o.mode as "market" | "limit",
        time: o.timeLabel ?? "",
        // rows saved before order types existed default to MARKET; a limit fill was a LIMIT
        orderType: (o.orderType === "MARKET" && o.mode === "limit" ? "LIMIT" : o.orderType) as OrderType,
        status: o.status as OrderStatus,
        expiryDate: o.expiryDate ?? undefined,
        date: o.placedDate ?? undefined,
        simulated: o.simulated || undefined,
        reason: o.reason ?? undefined,
      })),
    openOrders: openRows
      .filter((o) => o.limitPrice != null)
      .map((o) => ({
        symbol: o.symbol,
        side: o.side as "buy" | "sell",
        qty: o.qty,
        limitPrice: o.limitPrice as number,
        time: o.timeLabel ?? "",
        orderType: (o.orderType === "GTD" ? "GTD" : o.orderType === "GTT" ? "GTT" : "LIMIT") as "LIMIT" | "GTD" | "GTT",
        placedDate: o.placedDate ?? "",
        expiryDate: o.expiryDate ?? undefined,
        trigger: o.triggerSide === "above" || o.triggerSide === "below" ? o.triggerSide : undefined,
        placedAtMs: o.placedAtMs ?? undefined,
        stopLimit: o.stopLimit ?? undefined,
        pairId: o.pairId ?? undefined,
        workingSince: o.workingSince ?? undefined,
        ...(parseTrail(o.trail) ? { trail: parseTrail(o.trail) } : {}),
      })),
    notes,
    journal,
    sips: sips.map((p) => ({
      symbol: p.symbol,
      amount: p.amount,
      frequency: p.frequency as SipFrequency,
      nextDate: p.nextDate,
      anchorDay: p.anchorDay,
      status: p.status as SipStatus,
      installments: p.installments,
      createdAt: p.createdLabel ?? "",
    })),
    alerts: alerts.map((a) => ({
      id: a.id,
      symbol: a.symbol,
      condition: a.condition as "above" | "below",
      target: a.target,
      createdAt: a.createdAtLabel ?? "",
    })),
  };
}

/**
 * Overwrites the user's stored portfolio with `blob`. The terminal already holds the
 * authoritative in-memory state and debounces these writes, so a full replace inside
 * one transaction is simplest and race-free.
 */
export async function savePortfolio(userId: string, blob: PortfolioBlob): Promise<void> {
  const watchlist = (Array.isArray(blob.watchlist) ? blob.watchlist : []).filter((x): x is string => typeof x === "string").slice(0, MAX_WATCHLIST);
  // Custom lists are user input from the client: keep only well-formed, de-duplicated ones.
  const seenNames = new Set<string>([PRIMARY_LIST.toLowerCase()]);
  const lists: CustomList[] = [];
  for (const l of Array.isArray(blob.lists) ? blob.lists : []) {
    const name = typeof l?.name === "string" ? l.name.trim() : "";
    if (!name || seenNames.has(name.toLowerCase()) || lists.length >= MAX_LISTS) continue;
    seenNames.add(name.toLowerCase());
    const symbols = [...new Set(Array.isArray(l.symbols) ? l.symbols : [])]
      .filter((x): x is string => typeof x === "string" && isWatchSymbol(x))
      .slice(0, MAX_SYMBOLS_PER_LIST);
    lists.push({ name, symbols });
  }
  const holdings = Object.fromEntries(Object.entries(blob.holdings && typeof blob.holdings === "object" ? blob.holdings : {}).slice(0, MAX_HOLDINGS));
  const orderLog = (Array.isArray(blob.orderLog) ? blob.orderLog : []).slice(0, ORDER_LOG_LIMIT);
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  // Resting orders and SIPs are client input too — keep only well-formed ones.
  const openOrdersValid = (Array.isArray(blob.openOrders) ? blob.openOrders : []).filter(
    (o) =>
      typeof o?.symbol === "string" &&
      (o.side === "buy" || o.side === "sell") &&
      // resting orders are for whole shares: the same quantity rule the funds check applies when one is placed
      Number.isInteger(o.qty) &&
      o.qty >= 1 &&
      Number.isFinite(o.limitPrice) &&
      o.limitPrice > 0 &&
      (o.orderType === "LIMIT" || o.orderType === "GTD" || o.orderType === "GTT") &&
      ISO.test(o.placedDate) &&
      (o.orderType !== "GTD" || (typeof o.expiryDate === "string" && ISO.test(o.expiryDate))) &&
      (o.orderType !== "GTT" || ((o.trigger === "above" || o.trigger === "below") && typeof o.placedAtMs === "number" && Number.isFinite(o.placedAtMs))) &&
      // a stop-loss limit is a sale below the trigger; a pair id is a short string; "working since" is a time
      (o.stopLimit == null || (o.orderType === "GTT" && o.side === "sell" && o.trigger === "below" && Number.isFinite(o.stopLimit) && o.stopLimit > 0 && o.stopLimit <= o.limitPrice)) &&
      (o.pairId == null || (typeof o.pairId === "string" && o.pairId.length >= 1 && o.pairId.length <= 40)) &&
      (o.workingSince == null || (o.stopLimit != null && typeof o.workingSince === "number" && Number.isFinite(o.workingSince))) &&
      // a trailing stop is a stop-loss at the market: no limit, and it carries its state
      (o.trail == null || (o.orderType === "GTT" && o.side === "sell" && o.trigger === "below" && o.stopLimit == null && validTrail(o.trail)))
  );
  // a paper account keeps at most MAX_OPEN_GTT trigger orders open
  let gttKept = 0;
  const openOrders = openOrdersValid.filter((o) => o.orderType !== "GTT" || ++gttKept <= MAX_OPEN_GTT);
  const sips = (Array.isArray(blob.sips) ? blob.sips : [])
    .filter(
      (p) =>
        typeof p?.symbol === "string" &&
        p.amount > 0 &&
        (p.frequency === "weekly" || p.frequency === "monthly") &&
        ISO.test(p.nextDate) &&
        p.anchorDay >= 1 &&
        p.anchorDay <= 31 &&
        (p.status === "active" || p.status === "paused")
    )
    .slice(0, MAX_SIPS);
  const placedBase = Date.now();
  const alerts = (Array.isArray(blob.alerts) ? blob.alerts : []).slice(0, MAX_ALERTS);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      // `journal` is left as it is when the client sent none (a client from before the journal existed)
      data: { cash: typeof blob.cash === "number" ? blob.cash : 1000000, notes: noteMap(blob.notes), ...(blob.journal === undefined ? {} : { journal: journalMap(blob.journal) as unknown as Prisma.InputJsonObject }) },
    }),

    prisma.watchlist.deleteMany({ where: { userId } }),
    prisma.watchlist.createMany({
      data: [
        ...watchlist.map((symbol, position) => ({ userId, listName: PRIMARY_LIST, symbol, position })),
        // A "" marker row per list, so a list with no symbols yet survives a reload.
        ...lists.flatMap((l, i) => [
          // negative positions sort first, so reading back keeps the lists in tab order
          { userId, listName: l.name, symbol: "", position: i - MAX_LISTS },
          ...l.symbols.map((symbol, position) => ({ userId, listName: l.name, symbol, position })),
        ]),
      ],
    }),

    prisma.holding.deleteMany({ where: { userId } }),
    prisma.holding.createMany({
      data: Object.entries(holdings).map(([symbol, h]) => ({
        userId,
        symbol,
        qty: h.qty,
        avgPrice: h.avgPrice,
      })),
    }),

    prisma.order.deleteMany({ where: { userId } }),
    prisma.order.createMany({
      // Explicit, strictly decreasing timestamps: every row would otherwise get the same
      // "now" and read back in arbitrary order. Newest first, as the client keeps them.
      data: [
        ...openOrders.map((o) => ({
          userId,
          symbol: o.symbol,
          side: o.side,
          mode: "limit",
          orderType: o.orderType,
          qty: o.qty,
          limitPrice: o.limitPrice,
          status: "open",
          timeLabel: o.time,
          placedDate: o.placedDate,
          expiryDate: o.orderType === "GTD" ? o.expiryDate : null,
          triggerSide: o.orderType === "GTT" ? o.trigger : null,
          placedAtMs: o.orderType === "GTT" ? o.placedAtMs : null,
          stopLimit: o.orderType === "GTT" ? (o.stopLimit ?? null) : null,
          pairId: o.orderType === "GTT" ? (o.pairId ?? null) : null,
          workingSince: o.orderType === "GTT" ? (o.workingSince ?? null) : null,
          // only written when there is one, so an account with none never touches the column
          ...(o.orderType === "GTT" && o.trail ? { trail: JSON.stringify(o.trail) } : {}),
        })),
        ...orderLog.map((o) => {
          const status = o.status === "cancelled" || o.status === "expired" ? o.status : "filled";
          return {
            userId,
            symbol: o.symbol,
            side: o.side,
            mode: o.mode,
            orderType: o.orderType ?? (o.mode === "limit" ? "LIMIT" : "MARKET"),
            qty: o.qty,
            price: status === "filled" ? o.price : null,
            limitPrice: status === "filled" ? null : o.price,
            status,
            timeLabel: o.time,
            expiryDate: o.expiryDate ?? null,
            placedDate: typeof o.date === "string" && ISO.test(o.date) ? o.date : null,
            simulated: o.simulated === true,
            reason: typeof o.reason === "string" ? o.reason.slice(0, 200) : null,
          };
        }),
      ].map((row, i) => ({ ...row, placedAt: new Date(placedBase - i * 1000) })),
    }),

    prisma.sip.deleteMany({ where: { userId } }),
    prisma.sip.createMany({
      data: sips.map((p, position) => ({
        userId,
        symbol: p.symbol,
        amount: p.amount,
        frequency: p.frequency,
        nextDate: p.nextDate,
        anchorDay: p.anchorDay,
        status: p.status,
        installments: p.installments,
        createdLabel: p.createdAt,
        position,
      })),
    }),

    prisma.alert.deleteMany({ where: { userId } }),
    prisma.alert.createMany({
      data: alerts.map((a) => ({
        userId,
        symbol: a.symbol,
        condition: a.condition,
        target: a.target,
        createdAtLabel: a.createdAt,
      })),
    }),
  ]);
}
