"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { SYMBOL_MAP, typeOf } from "@/lib/symbols";
import { CRYPTO_POLL_MS, MIN_GAP_MS, equityPollMs, pollDelay } from "@/lib/quote-poll";
import { newId } from "@/lib/ids";
import { pollWhileVisible } from "@/lib/visible-poll";
import { isMarketOpen } from "@/lib/market-calendar";
import { infoFor, isDynamicEquity, isOnDemandId, isTradableId, type DynamicQuote, type QuoteState } from "@/lib/dynamic-symbols";
import { quoteIdsFor } from "@/lib/quote-ids";
import { fmt, fmtINR, istClock } from "@/lib/helpers";
import { storage } from "@/lib/storage";
import { recordAccountFire } from "@/lib/alerts/store";
import { saveStatus } from "@/lib/save-status";
import { journalMap, withEntry, type Journal } from "@/lib/journal";
import { displayName, isContractId, parseContractId } from "@/lib/contract";
import { simulateChain } from "@/lib/options";
import { resampleToDaily } from "@/lib/resample";
import {
  ORDER_LOG_LIMIT,
  isRestingOrderExpired,
  isSipExecutable,
  nextSipDate,
  sipError,
  sipFill,
  type OrderStatus,
  type OrderType,
  type SipFrequency,
  type SipPlan,
  type SipStatus,
} from "@/lib/orders";
import { MAX_SYMBOLS_PER_LIST, PRIMARY_LIST, STARTER_WATCHLIST, isIndexSymbol, listNameError, type CustomList } from "@/lib/watchlists";
import { fillShortfall, fundsError, type OrderRequest, type OrderResult } from "@/lib/order-check";
import { ORDER_TYPE_LABEL } from "@/lib/orders";
import { GTT_CATCHUP_KEY, GTT_CATCHUP_SYMBOLS, MAX_OPEN_GTT, catchUpOnce, catchUpWindow, type CatchUpEnv, gttError, triggerDirection } from "@/lib/gtt";
import { capToHeld, decideCatchUp, decideTick, isStop, oversellError, pairPeers, reservedQty, stopError, stopLabel, targetError } from "@/lib/stops";
import { applyTrail, trailError, trailLevel, trailStep, watchedFrom } from "@/lib/trailing-stop";
import type {
  Candle,
  Holdings,
  OrderLogEntry,
  OpenOrder,
  PriceAlert,
  Toast,
  LiveSource,
  SymbolInfo,
  StopTrail,
} from "@/lib/types";

type ViewId =
  | "dashboard"
  | "trade"
  | "pulse"
  | "markets"
  | "movers"
  | "watchlist"
  | "fno"
  | "options"
  | "buildup"
  | "fiidii"
  | "mtf"
  | "calendar"
  | "journal"
  | "news"
  | "alerts"
  | "orders"
  | "portfolio";

interface TradeInput {
  mode: "market" | "limit" | "gtd";
  side: "buy" | "sell";
  qty: number;
  limitPrice?: number;
  /** YYYY-MM-DD — required for "gtd" */
  expiryDate?: string;
}

interface NewSip {
  symbol: string;
  amount: number;
  frequency: SipFrequency;
  startDate: string;
}

interface ZestoxxContextValue {
  watchlist: string[];
  selected: string;
  setSelected: (id: string) => void;
  histories: Record<string, Candle[]>;
  live: Record<string, number>;
  liveSource: LiveSource;
  cash: number;
  holdings: Holdings;
  orderLog: OrderLogEntry[];
  openOrders: OpenOrder[];
  compareWith: string | null;
  setCompareWith: React.Dispatch<React.SetStateAction<string | null>>;
  alerts: PriceAlert[];
  setAlerts: React.Dispatch<React.SetStateAction<PriceAlert[]>>;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  /** Show a short message as a toast (the alerts of this device use it when one fires). */
  notify: (text: string) => void;
  formula: string;
  setFormula: React.Dispatch<React.SetStateAction<string>>;
  sym: SymbolInfo;
  price: number;
  chg: number;
  /** Day-change % for any symbol (price vs previous close). */
  chgFor: (id: string) => number;
  /** Previous-close reference for any symbol. */
  prevCloseFor: (id: string) => number;
  /** True only when this symbol's price and previous close came from a live feed. Nothing is generated: until then the symbol has no price. */
  hasFeedQuote: (id: string) => boolean;
  /** True only when this symbol's candle history came from a feed. Until then `histories` has no bars for it (nothing is generated). */
  hasRealHistory: (id: string) => boolean;
  setActiveView: (v: ViewId) => void;
  /** Place a paper order for the selected symbol. Returns the reason it was refused (funds, holdings, no price), or null when it was placed or filled. */
  onTrade: (t: TradeInput) => string | null;
  /** Place a paper order for any symbol and get what came of it: filled, resting, or refused with the reason. */
  placeOrder: (o: OrderRequest) => OrderResult;
  /** Market paper trade in an option contract (id from makeContractId); qty is in units, not lots. */
  tradeContract: (t: { id: string; side: "buy" | "sell"; qty: number; price: number }) => void;
  onAddAlert: (symId: string) => void;
  cancelOrder: (id: number) => void;
  /** Place a GTT / stop-loss order: trades the quantity when the price reaches the trigger. Returns an error message, or null when placed. */
  /**
   * Place a GTT. With `replaceId` it edits one: the open GTT with that id is cancelled and the new one is created, starting now (the time it was
   * placed resets). Returns an error message, or null when placed.
   */
  createGtt: (o: { symbol: string; side: "buy" | "sell"; qty: number; trigger: number }, replaceId?: number) => string | null;
  /**
   * Place a stop-loss (a trigger, and an optional limit price: SL, or none: SL-M), a target, or both as a pair (one cancels the other) on shares held.
   * With `replaceId` it replaces that open stop-loss or target (and keeps its pair). Returns an error message, or null when placed.
   */
  placeExit: (o: { symbol: string; qty: number; stop?: { trigger?: number; limit?: number | null; trail?: { by: "rupees" | "percent"; amount: number; tick: number } }; target?: { trigger: number } }, replaceId?: number) => string | null;
  /**
   * Keep live quotes coming for these symbols while the caller is on screen (the owner key is the caller's own; an empty list stops it). Only
   * NSE equities and ETFs the app does not chart on its own need this: the twelve it charts are always priced.
   */
  watchQuotes: (owner: string, ids: string[]) => void;
  /** What the feed last said about a symbol the app does not chart on its own; undefined until it has answered. "none" = no recent trades. */
  quoteStateOf: (id: string) => QuoteState | "unavailable" | undefined;
  /** When the price held for a symbol was read from the feed (ms since the epoch); undefined when it has none. The screens say so when it is older than 10 s. */
  quoteAtFor: (id: string) => number | undefined;
  /** the symbols the app asks /api/quotes about whatever is on screen (held, a resting order or an alert on them): a list showing one takes this price, and does not ask for it again */
  sharedQuoteIds: ReadonlySet<string>;
  /** the name the quote feed gave a symbol the app does not chart on its own; undefined until it has answered */
  quoteNameFor: (id: string) => string | undefined;
  /** the guest's notes on symbols */
  notes: Record<string, string>;
  setNote: (symbol: string, text: string) => void;
  /** the guest's notes and tags on their trades, by trade key (lib/journal.ts), and a setter that removes the entry when both are empty */
  journal: Journal;
  setJournalEntry: (key: string, note: string, tags: string[]) => void;
  /** Add to any list, the primary one included (which holds only symbols the app can chart). Returns an error message, or null when added. */
  addToAnyList: (list: string, symbol: string) => string | null;
  removeFromAnyList: (list: string, symbol: string) => void;
  /** Move a symbol one place up or down in a list. */
  moveInList: (list: string, symbol: string, direction: -1 | 1) => void;
  /** "Reset my paper account": the starting balance and nothing else, for this guest. Reloads the page on success; false when it failed. */
  resetPaperAccount: () => Promise<boolean>;
  sips: SipPlan[];
  /** Returns an error message, or null when the plan was created. */
  createSip: (s: NewSip) => string | null;
  setSipStatus: (id: number, status: SipStatus) => void;
  cancelSip: (id: number) => void;
  /** Sells the whole position at the last price. */
  exitPosition: (id: string) => void;
  /** Returns an error message (a symbol that is not an NSE stock, ETF or index, a full list), or null when added. */
  addToWatchlist: (id: string) => string | null;
  removeFromWatchlist: (id: string) => void;
  /** Puts My Watchlist back to the starter list (STARTER_WATCHLIST). The custom lists are not touched. */
  resetWatchlist: () => void;
  /** Custom watchlists beside the primary one; their symbols are any NSE trading symbols. */
  lists: CustomList[];
  /** Returns an error message, or null when the list was created. */
  createList: (name: string, symbols?: string[]) => string | null;
  deleteList: (name: string) => void;
  /** Returns an error message, or null when added. */
  addToList: (name: string, symbol: string) => string | null;
  removeFromList: (name: string, symbol: string) => void;
}

const ZestoxxContext = createContext<ZestoxxContextValue | null>(null);

/**
 * Symbols the app does not chart on its own are polled at the pace of the app's own feed (lib/quote-poll.ts: every 3 s with the market open, once a minute
 * when it is shut, slower after each failure in a row), only while the page is visible, and never twice within 2 s.
 */
const QUOTE_GAP_MS = MIN_GAP_MS;

export function useZestoxx(): ZestoxxContextValue {
  const ctx = useContext(ZestoxxContext);
  if (!ctx) throw new Error("useZestoxx must be used within <ZestoxxProvider>");
  return ctx;
}

/** Client-only ids aren't stored; the database mints its own. */
function withoutId<T extends { id: unknown }>(o: T): Omit<T, "id"> {
  const copy = { ...o };
  delete (copy as { id?: unknown }).id;
  return copy;
}

export function ZestoxxProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();

  // what an account with nothing saved starts with (a saved list replaces it when the portfolio loads)
  const [watchlist, setWatchlist] = useState<string[]>([...STARTER_WATCHLIST]);
  const [selected, setSelectedState] = useState("RELIANCE");
  const selectedRef = useRef(selected);
  const setSelected = useCallback((id: string) => {
    selectedRef.current = id;
    setSelectedState(id);
  }, []);

  // Candles and prices start empty: a symbol has a price and a chart only once a real feed has answered for it. Nothing is generated.
  const [histories, setHistories] = useState<Record<string, Candle[]>>({});
  const [live, setLive] = useState<Record<string, number>>({});
  // Previous close per symbol, from the live feeds (Upstox `cp` / crypto 24h).
  const [prevClose, setPrevClose] = useState<Record<string, number>>({});
  const [cash, setCash] = useState(1000000);
  const [holdings, setHoldings] = useState<Holdings>({});
  const [lists, setLists] = useState<CustomList[]>([]);
  const [sips, setSips] = useState<SipPlan[]>([]);
  const [orderLog, setOrderLog] = useState<OrderLogEntry[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [journal, setJournal] = useState<Journal>({});
  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([]);
  const openOrdersRef = useRef(openOrders);
  const [compareWith, setCompareWith] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [formula, setFormula] = useState("");
  const [liveSource, setLiveSource] = useState<LiveSource>({});
  const [realHistory, setRealHistory] = useState<Record<string, boolean>>({});
  // NSE equities and ETFs beyond the twelve the app charts: what the quote feed said about each, and the name the instrument list gave it.
  const [dynState, setDynState] = useState<Record<string, QuoteState | "unavailable">>({});
  const [dynNames, setDynNames] = useState<Record<string, string>>({});
  // when each held price was read from its feed (the server says so with every price), for the screens to say when it is old
  const [quoteAt, setQuoteAt] = useState<Record<string, number>>({});
  const hydrated = useRef(false);
  const firedOrders = useRef(new Set<number>());
  const cashRef = useRef(cash);
  const holdingsRef = useRef(holdings);
  /** cancels a GTT that cannot trade when it triggers (set below, once closeOrders exists) */
  const closeGttRef = useRef<(o: OpenOrder, status: "cancelled", text: string, reason?: string) => void>(() => {});
  /** after a sale: cuts the stop-loss and target orders back to the shares still held (set below, once closeOrders exists) */
  const capOrdersRef = useRef<(symbol: string, left: number) => void>(() => {});
  /** after a stop-loss or target sells: cancels the other order of its pair (set below) */
  const cancelPeersRef = useRef<(o: OpenOrder, what: string) => void>(() => {});
  /** true once the first market-data pull has answered (or failed) */
  const feedSettled = useRef(false);
  // Symbols that already have a live quote (price + previous close arrive as one unit).
  const quotedRef = useRef<Set<string>>(new Set());
  // The latest quoted price of each of those symbols: a quote can arrive before the candle history it belongs on, and the history must not wipe it out.
  const quotedPriceRef = useRef<Record<string, number>>({});

  const setActiveView = useCallback(
    (v: ViewId) => {
      if (v === "trade") router.push(`/app/trade/${selectedRef.current}`);
      else router.push(`/app/${v}`);
    },
    [router]
  );

  const onAddAlert = useCallback(
    (symId: string) => {
      // one place for alerts: the list opens the setup screen for this symbol
      router.push(`/app/my-alerts?new=${encodeURIComponent(symId)}`);
    },
    [router]
  );
  const dismissToast = useCallback(
    (id: number) => setToasts((t) => t.filter((x) => x.id !== id)),
    []
  );

  const fillOrder = useCallback(
    (symbol: string, side: "buy" | "sell", qty: number, price: number, orderType: OrderType = "MARKET", extra?: { simulated?: boolean; date?: string; time?: string }) => {
      const cost = price * qty;
      // keep the refs the funds checks read up to date at once (state, and the refs copied from it, only catch up on the next render)
      cashRef.current += side === "buy" ? -cost : cost;
      const heldNow = holdingsRef.current[symbol];
      const heldQty = (heldNow?.qty ?? 0) + (side === "buy" ? qty : -qty);
      const nextHoldings = { ...holdingsRef.current };
      if (heldQty <= 0) delete nextHoldings[symbol];
      else nextHoldings[symbol] = { qty: heldQty, avgPrice: side === "buy" ? ((heldNow?.avgPrice ?? 0) * (heldNow?.qty ?? 0) + cost) / heldQty : (heldNow?.avgPrice ?? 0) };
      holdingsRef.current = nextHoldings;
      // a sale that leaves fewer shares than the stop-loss and target orders cover cuts them back (a pair together)
      if (side === "sell") queueMicrotask(() => capOrdersRef.current(symbol, nextHoldings[symbol]?.qty ?? 0));
      if (side === "buy") {
        setCash((c) => c - cost);
        setHoldings((h) => {
          const cur = h[symbol] || { qty: 0, avgPrice: 0 };
          const newQty = cur.qty + qty;
          const newAvg = (cur.avgPrice * cur.qty + cost) / newQty;
          return { ...h, [symbol]: { qty: newQty, avgPrice: newAvg } };
        });
      } else {
        setCash((c) => c + cost);
        setHoldings((h) => {
          const cur = h[symbol];
          if (!cur) return h;
          const newQty = cur.qty - qty;
          const copy = { ...h };
          if (newQty <= 0) delete copy[symbol];
          else copy[symbol] = { ...cur, qty: newQty };
          return copy;
        });
      }
      setOrderLog((log) =>
        [
          {
            id: newId(),
            symbol,
            side,
            qty,
            price,
            mode: orderType === "LIMIT" || orderType === "GTD" ? ("limit" as const) : ("market" as const),
            orderType,
            status: "filled" as const,
            time: extra?.time ?? new Date().toLocaleTimeString("en-IN"),
            date: extra?.date ?? istClock().date,
            simulated: extra?.simulated || undefined,
          },
          ...log,
        ].slice(0, ORDER_LOG_LIMIT)
      );
    },
    []
  );

  useEffect(() => {
    const interval = setInterval(() => {
      // Nothing moves a price here: `live` changes only when a real quote arrives. This tick only checks resting orders and alerts against those real prices.
      setLive((prev) => {
        const next = prev;
        openOrders.forEach((o) => {
          const p = next[o.symbol];
          if (!(p > 0)) return;
          const gtt = o.orderType === "GTT";
          if (gtt) {
            // a stop-loss, a target or a buy trigger: lib/stops.ts decides (the gap rule, the limit, the account checked again at the moment it trades)
            // (-id marks "went to working": it only stops a second 'working' before the order is updated, never a working order's own fill)
            if (firedOrders.current.has(o.id) || (o.workingSince == null && firedOrders.current.has(-o.id))) return;
            const d = decideTick(o, p, { cash: cashRef.current, held: holdingsRef.current[o.symbol]?.qty ?? 0 });
            if (d.act === "wait") {
              // a trailing stop-loss that was not reached: a new high raises it (never lowers it). Checked after the stop, so a price that fell to the stop sells first.
              if (o.trail && isStop(o) && trailStep(o, p, Date.now())) {
                queueMicrotask(() => setOpenOrders((cur) => cur.map((x) => (x.id === o.id && x.trail ? applyTrail(x, trailStep(x, p, Date.now())) : x))));
              }
              return;
            }
            const type = typeOf(o.symbol);
            if (d.act === "working") {
              // the stop-loss's limit is above the price (it gapped): it does not sell below its limit, so it waits for the limit
              firedOrders.current.add(-o.id);
              const at = Date.now();
              queueMicrotask(() => {
                setOpenOrders((cur) => cur.map((x) => (x.id === o.id ? { ...x, workingSince: at } : x)));
                setToasts((t) => [...t, { id: newId(), text: `${stopLabel(o)} triggered on ${o.symbol} at ${fmt(p, type)}, under your limit of ${fmt(o.stopLimit ?? 0, type)}, so it did not sell. It waits, and sells at ${fmt(o.stopLimit ?? 0, type)} if the price comes back to it.` }]);
              });
              return;
            }
            firedOrders.current.add(o.id);
            if (d.act === "cancel") {
              queueMicrotask(() => closeGttRef.current(o, "cancelled", `${stopLabel(o)} ${o.side} ${o.qty} ${o.symbol} was cancelled when it triggered: ${d.reason}.`, d.reason));
              return;
            }
            // its pair is cancelled in the same breath: nothing may fire it between this fill and that cancel
            for (const peer of pairPeers(openOrdersRef.current, o)) firedOrders.current.add(peer.id);
            fillOrder(o.symbol, o.side, o.qty, d.price, o.orderType);
            setOpenOrders((cur) => cur.filter((x) => x.id !== o.id));
            const text = `${stopLabel(o)} triggered: ${o.side} ${o.qty} ${o.symbol} @ ${fmt(d.price, type)}`;
            queueMicrotask(() => {
              setToasts((t) => [...t, { id: newId(), text }]);
              cancelPeersRef.current(o, stopLabel(o));
            });
            return;
          }
          const crossed = o.side === "buy" ? p <= o.limitPrice : p >= o.limitPrice;
          // This runs inside a state updater, which React may invoke twice in dev — fire once.
          if (crossed && !firedOrders.current.has(o.id)) {
            firedOrders.current.add(o.id);
            // Any resting order is checked again at the moment it fills (the account may have changed since it was placed): a limit or GTD order
            // trades at its limit price. If the account cannot do it, the order is cancelled with the reason.
            const at = o.limitPrice;
            const short = fundsError({ side: o.side, qty: o.qty, price: at, cash: cashRef.current, held: holdingsRef.current[o.symbol]?.qty ?? 0, symbol: o.symbol });
            if (short) {
              queueMicrotask(() => closeGttRef.current(o, "cancelled", `${ORDER_TYPE_LABEL[o.orderType]} ${o.side} ${o.qty} ${o.symbol} was cancelled when it triggered: ${fillShortfall(o.side)}.`, fillShortfall(o.side)));
              return;
            }
            fillOrder(o.symbol, o.side, o.qty, at, o.orderType);
            setOpenOrders((cur) => cur.filter((x) => x.id !== o.id));
          }
        });
        alerts.forEach((a) => {
          const p = next[a.symbol];
          if (!(p > 0)) return; // no real price for it: nothing to compare
          const crossed = a.condition === "above" ? p >= a.target : p <= a.target;
          if (crossed) {
            setToasts((t) => [
              ...t,
              {
                id: newId(),
                text: `${a.symbol} is now ${a.condition} ${fmt(a.target, typeOf(a.symbol))}`,
              },
            ]);
            setAlerts((cur) => cur.filter((x) => x.id !== a.id));
            // the account keeps no history of a fired alert: this device keeps the record (the real price and time), so it is listed with the others
            queueMicrotask(() => recordAccountFire(a, p, Date.now()));
          }
        });
        return next;
      });
    }, 2000);
    return () => clearInterval(interval);
  }, [openOrders, fillOrder, alerts]);

  /* ---- real market data ----
   * A symbol has no price and no chart until a real feed answers for it; then it is filled in and its badge says "Live data":
   *   - crypto (BTC/ETH/SOL): CoinGecko, key-less
   *   - NSE/BSE equities & indices: Upstox (Analytics Token), when configured
   * Both are proxied through /api/market-data so credentials and CORS stay server-side.
   * Any failure is silent — that symbol stays without a price ("--") until a feed answers. */
  useEffect(() => {
    let cancelled = false;

    /** `tzOffsetMs`: how far ahead of UTC the feed's calendar day is (IST, 5.5 h, for Indian symbols); a bar's `t` is its calendar day at 00:00 UTC. */
    const applyHistory = (data: Record<string, number[][]>, tzOffsetMs = 0) => {
      const ids = Object.keys(data).filter((id) => Array.isArray(data[id]) && data[id].length >= 10);
      if (cancelled || ids.length === 0) return;
      setHistories((prev) => {
        const next = { ...prev };
        ids.forEach((id) => {
          const bars = data[id].map((c) => ({
            t: Math.floor((c[0] + tzOffsetMs) / 86_400_000) * 86_400,
            open: c[1],
            high: c[2],
            low: c[3],
            close: c[4],
            // real feeds send volume at index 5; CoinGecko's OHLC doesn't, and a volume is never made up
            volume: Number.isFinite(c[5]) ? c[5] : 0,
          }));
          // a quote that got here first goes on the last bar, as it would have had the history come first
          const p = quotedPriceRef.current[id];
          if (p > 0 && bars.length > 0) {
            const last = bars[bars.length - 1];
            bars[bars.length - 1] = { ...last, close: p, high: Math.max(last.high, p), low: Math.min(last.low, p) };
          }
          next[id] = bars;
        });
        return next;
      });
      // The price comes only from a quote (a quote's price and previous close are one consistent unit): the last candle's close is not a price.
      setLiveSource((prev) => {
        const next = { ...prev };
        ids.forEach((id) => (next[id] = "live"));
        return next;
      });
      setRealHistory((prev) => {
        const next = { ...prev };
        ids.forEach((id) => (next[id] = true));
        return next;
      });
    };

    (async () => {
      for (const asset of ["crypto-ohlc", "equity-ohlc"]) {
        try {
          const res = await fetch(`/api/market-data?asset=${asset}`);
          if (!res.ok || cancelled) continue;
          const data = (await res.json()) as Record<string, number[][]>;
          // CoinGecko sends 4-hour bars; everything downstream (the chart's D timeframe, Pulse's RSI) is daily. UTC day boundaries.
          if (asset === "crypto-ohlc") for (const id of Object.keys(data)) if (Array.isArray(data[id])) data[id] = resampleToDaily(data[id]);
          applyHistory(data, asset === "crypto-ohlc" ? 0 : 19_800_000);
        } catch {
          // that family has no history until a later visit
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // The two families are separate loops: a slow CoinGecko answer must not hold back the exchange prices (or the other way round). Each asks again
    // every few seconds while the page is visible (the exchange feed every 5 s with the market open, once a minute when it is shut; crypto every 15 s),
    // waits longer after each failure in a row, stops while the tab is hidden, and asks at once when the tab is visible again or the network is back.
    type Asset = "crypto" | "equity";
    const loops: Record<Asset, { timer: ReturnType<typeof setTimeout> | null; failures: number; last: number; busy: boolean }> = {
      crypto: { timer: null, failures: 0, last: 0, busy: false },
      equity: { timer: null, failures: 0, last: 0, busy: false },
    };
    let stopped = false;
    const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

    /** one answer from /api/market-data; true when it priced something */
    const pullOne = async (asset: Asset): Promise<boolean> => {
      try {
        const res = await fetch(`/api/market-data?asset=${asset}`);
        if (!res.ok) return false;
        const quotes: Record<string, { price: number; prevClose: number; at?: number }> = await res.json();
        const ids = Object.keys(quotes).filter((id) => quotes[id]?.price > 0);
        if (ids.length === 0) return false;
        ids.forEach((id) => {
          quotedRef.current.add(id);
          quotedPriceRef.current[id] = quotes[id].price;
        });
        const receivedAt = Date.now();
        setQuoteAt((prev) => {
          const next = { ...prev };
          ids.forEach((id) => (next[id] = quotes[id].at ?? receivedAt));
          return next;
        });
        setLive((prev) => {
          const next = { ...prev };
          ids.forEach((id) => (next[id] = quotes[id].price));
          return next;
        });
        setPrevClose((prev) => {
          const next = { ...prev };
          ids.forEach((id) => {
            if (quotes[id].prevClose > 0) next[id] = quotes[id].prevClose;
          });
          return next;
        });
        setHistories((prev) => {
          const next = { ...prev };
          ids.forEach((id) => {
            if (!next[id]) return;
            const arr = next[id];
            const last = arr[arr.length - 1];
            const p = quotes[id].price;
            next[id] = [
              ...arr.slice(0, -1),
              { ...last, close: p, high: Math.max(last.high, p), low: Math.min(last.low, p) },
            ];
          });
          return next;
        });
        setLiveSource((prev) => {
          if (ids.every((id) => prev[id] === "live")) return prev;
          const next = { ...prev };
          ids.forEach((id) => (next[id] = "live"));
          return next;
        });
        return true;
      } catch {
        return false; // keep last known values
      }
    };

    const schedule = (asset: Asset) => {
      const l = loops[asset];
      if (l.timer) clearTimeout(l.timer);
      l.timer = null;
      if (stopped || !visible()) return;
      const base = asset === "crypto" ? CRYPTO_POLL_MS : equityPollMs(isMarketOpen(new Date()));
      l.timer = setTimeout(() => void run(asset), pollDelay(base, l.failures));
    };
    const run = async (asset: Asset): Promise<void> => {
      const l = loops[asset];
      if (l.busy || stopped) return;
      l.busy = true;
      if (l.timer) clearTimeout(l.timer);
      l.timer = null;
      const ok = await pullOne(asset);
      l.busy = false;
      l.last = Date.now();
      l.failures = ok ? 0 : l.failures + 1;
      schedule(asset);
    };
    /** the tab is back, or the network is: ask now (not within MIN_GAP_MS of the last time) */
    const wake = (resetFailures: boolean) => {
      if (!visible()) return;
      for (const asset of ["crypto", "equity"] as const) {
        const l = loops[asset];
        if (resetFailures) l.failures = 0;
        if (Date.now() - l.last >= MIN_GAP_MS) void run(asset);
        else schedule(asset);
      }
    };
    const onVisibility = () => {
      if (visible()) wake(false);
      else
        for (const l of Object.values(loops)) {
          if (l.timer) clearTimeout(l.timer);
          l.timer = null;
        }
    };
    const onOnline = () => wake(true);

    void Promise.all([run("crypto"), run("equity")]).then(() => {
      feedSettled.current = true;
    });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      for (const l of Object.values(loops)) if (l.timer) clearTimeout(l.timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  /* ---- persistence (survives refresh, this browser only) ---- */
  useEffect(() => {
    (async () => {
      try {
        const res = await storage.get("zestoxx:portfolio");
        if (res?.value) {
          const saved = JSON.parse(res.value);
          if (saved.watchlist) setWatchlist(saved.watchlist);
          if (Array.isArray(saved.lists)) setLists(saved.lists);
          // Resting orders and SIPs are stored without client ids — mint fresh ones.
          if (Array.isArray(saved.openOrders)) {
            setOpenOrders(saved.openOrders.map((o: Omit<OpenOrder, "id">) => ({ ...o, id: newId() })));
          }
          if (Array.isArray(saved.sips)) {
            setSips(saved.sips.map((p: Omit<SipPlan, "id">) => ({ ...p, id: newId() })));
          }
          if (saved.cash != null) setCash(saved.cash);
          if (saved.holdings) setHoldings(saved.holdings);
          if (saved.orderLog) setOrderLog(saved.orderLog);
          if (saved.alerts) setAlerts(saved.alerts);
          if (saved.notes && typeof saved.notes === "object") setNotes(saved.notes);
          if (saved.journal && typeof saved.journal === "object") setJournal(journalMap(saved.journal));
        }
      } catch {
        // no saved data yet — start fresh
      } finally {
        hydrated.current = true;
      }
    })();
  }, []);

  // The account as it is now, as the one string that is saved. Kept in a ref so that "Try again" in the not-saved notice saves what is on
  // the screen now, not what it was when the notice came up.
  const accountNow = useRef<() => string>(() => "{}");
  useEffect(() => {
    accountNow.current = () =>
      JSON.stringify({
        watchlist,
        lists,
        cash,
        holdings,
        orderLog,
        openOrders: openOrders.map(withoutId),
        sips: sips.map(withoutId),
        alerts,
        notes,
        journal,
      });
    if (!hydrated.current) return;
    const t = setTimeout(() => {
      if (!hydrated.current) return; // a reset is under way
      storage.set("zestoxx:portfolio", accountNow.current()).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [watchlist, lists, cash, holdings, orderLog, openOrders, sips, alerts, notes, journal]);

  // "Try again" in the not-saved notice (components/SaveNotice.tsx)
  useEffect(() => {
    saveStatus.setRetry(async () => (hydrated.current ? storage.set("zestoxx:portfolio", accountNow.current()) : false));
    return () => saveStatus.setRetry(null);
  }, []);

  useEffect(() => {
    if (toasts.length === 0) return;
    const t = setTimeout(() => setToasts((cur) => cur.slice(1)), 4500);
    return () => clearTimeout(t);
  }, [toasts]);

  // Mark-to-market for held option contracts. Their ids aren't in SYMBOLS, so nothing else
  // prices them: poll Upstox for live contracts, re-price simulated ones from the
  // simulated chain at the current underlying spot.
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  // the contracts whose premium is read: the ones held, and the ones with an open stop-loss, target or GTT (those fire on the premium while the app is open)
  const contractIds = useMemo(
    () => [...new Set([...Object.keys(holdings), ...openOrders.map((o) => o.symbol)].filter((id) => id.includes("#")))].sort().join("\n"),
    [holdings, openOrders]
  );
  // with an order waiting on a contract's premium it is read every 10 s (the 2 s check of the orders then has a fresh price), else every 30 s
  const watchingContracts = useMemo(() => openOrders.some((o) => o.symbol.includes("#")), [openOrders]);

  useEffect(() => {
    if (!contractIds) return;
    let cancelled = false;

    const refresh = async () => {
      const marks: Record<string, number> = {};
      const idByKey: Record<string, string> = {};
      for (const id of contractIds.split("\n")) {
        const p = parseContractId(id);
        if (!p) continue;
        if (!p.sim) {
          idByKey[p.key] = id;
          continue;
        }
        const spot = liveRef.current[p.sim.underlying];
        if (!(spot > 0)) continue;
        const row = simulateChain(p.sim.underlying, spot, p.sim.expiry).rows.find(
          (r) => r.strike === p.sim!.strike
        );
        const leg = row && (p.sim.type === "CE" ? row.call : row.put);
        if (leg) marks[id] = leg.ltp;
      }

      const keys = Object.keys(idByKey).slice(0, 50);
      if (keys.length) {
        try {
          const res = await fetch(`/api/option-marks?keys=${encodeURIComponent(keys.join(","))}`);
          const data = res.ok ? await res.json() : null;
          if (data?.source === "live") {
            for (const [k, ltp] of Object.entries(data.marks as Record<string, number>)) {
              if (idByKey[k]) marks[idByKey[k]] = ltp;
            }
          }
        } catch {
          // keep the previous marks
        }
      }
      if (!cancelled && Object.keys(marks).length) setLive((l) => ({ ...l, ...marks }));
    };

    refresh();
    // the marks of held options, and of options with an order waiting (only while the page is in view; an order on a contract is checked only while Zestoxx is open, and the missed candles of a contract are not read)
    const stop = pollWhileVisible(() => void refresh(), watchingContracts ? 10_000 : 30_000);
    return () => {
      cancelled = true;
      stop();
    };
  }, [contractIds, watchingContracts]);

  /**
   * Place a paper order for any symbol: a market order fills at the live price now; a limit or GTD order rests until the live price reaches it
   * (while the app is open). Every order is checked against the account first (lib/order-check.ts), and a resting one again when it fills.
   */
  const placeOrder = useCallback(
    ({ symbol, mode, side, qty, limitPrice, expiryDate }: OrderRequest): OrderResult => {
      const refuse = (reason: string): OrderResult => ({ status: "refused", reason });
      if (!isTradableId(symbol)) return refuse("Zestoxx cannot trade this symbol.");
      const held = holdingsRef.current[symbol]?.qty ?? 0;
      if (mode === "market") {
        // a paper market order fills at the live price; with none (a symbol with no recent trades) there is no order
        const at = live[symbol];
        if (!(at > 0)) return refuse("There is no live price for this symbol, so there is nothing to fill an order at.");
        const err = fundsError({ side, qty, price: at, cash: cashRef.current, held, symbol }) ?? (side === "sell" ? oversellError({ qty, held, reserved: reservedQty(openOrdersRef.current, symbol) }) : null);
        if (err) return refuse(err);
        fillOrder(symbol, side, qty, at);
        return { status: "filled", symbol, side, qty, price: at, cashAfter: cashRef.current };
      }
      // a resting order is checked now, at its limit price, and again when it fills
      if (!(Number(limitPrice) > 0)) return refuse("Enter a limit price above 0.");
      const err = fundsError({ side, qty, price: limitPrice as number, cash: cashRef.current, held, symbol }) ?? (side === "sell" ? oversellError({ qty, held, reserved: reservedQty(openOrdersRef.current, symbol) }) : null);
      if (err) return refuse(err);
      const orderType = mode === "gtd" ? "GTD" : "LIMIT";
      setOpenOrders((cur) => [
        {
          id: newId(),
          symbol,
          side,
          qty,
          limitPrice: limitPrice as number,
          time: new Date().toLocaleTimeString("en-IN"),
          orderType,
          placedDate: istClock().date,
          expiryDate: mode === "gtd" ? expiryDate : undefined,
        },
        ...cur,
      ]);
      return { status: "pending", symbol, side, qty, limitPrice: limitPrice as number, orderType, expiryDate: mode === "gtd" ? expiryDate : undefined };
    },
    [live, fillOrder]
  );

  /** The desktop form's order for the selected symbol: the reason it was refused, or null. */
  const onTrade = useCallback(
    (t: TradeInput): string | null => {
      const r = placeOrder({ ...t, symbol: selectedRef.current });
      return r.status === "refused" ? r.reason : null;
    },
    [placeOrder]
  );

  const tradeContract = useCallback(
    ({ id, side, qty, price }: { id: string; side: "buy" | "sell"; qty: number; price: number }) => {
      fillOrder(id, side, qty, price);
      // Seed the mark with the fill so the portfolio is right until the next poll.
      setLive((l) => ({ ...l, [id]: price }));
    },
    [fillOrder]
  );

  /* ---- order lifecycle: cancel, expire, SIPs ---- */

  const sipsRef = useRef(sips);
  useEffect(() => {
    openOrdersRef.current = openOrders;
    sipsRef.current = sips;
    cashRef.current = cash;
    holdingsRef.current = holdings;
  }, [openOrders, sips, cash, holdings]);

  /* ---- any other NSE equity or ETF: quotes and candles on demand ----
   * Quotes are fetched only for symbols that need watching, all in one request (at most MAX_QUOTE_SYMBOLS), at most every QUOTE_GAP_MS, and only
   * while the page is visible:
   *   - symbols on screen, which a view registers with watchQuotes (the chart, the symbol sheet, the portfolio);
   *   - symbols held, because the account value in the header shows them;
   *   - symbols with an open order, GTT or alert, because those are what fire while the app is open.
   * A symbol the feed has no last price for is "none" (no recent trades): its price is left out, never made up. */
  const watched = useRef(new Map<string, string[]>());
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteLastAt = useRef(0);
  const quoteBusy = useRef(false);
  /** failures in a row of the quote poll: each doubles the wait, up to a minute */
  const quoteFailures = useRef(0);
  const alertsRef = useRef(alerts);
  useEffect(() => {
    alertsRef.current = alerts;
  }, [alerts]);

  const quoteIds = useCallback((): string[] => {
    return quoteIdsFor(
      Object.keys(holdingsRef.current),
      openOrdersRef.current.map((o) => o.symbol),
      alertsRef.current.map((a) => a.symbol),
      [...watched.current.values()].flat()
    ).ids;
  }, []);
  /** the symbols asked about whatever is on screen (held, with a resting order or an alert): a list that shows one of them uses this price instead of asking for it again */
  const sharedQuoteIds = useMemo<ReadonlySet<string>>(
    () => new Set(quoteIdsFor(Object.keys(holdings), openOrders.map((o) => o.symbol), alerts.map((a) => a.symbol), []).shared),
    [holdings, openOrders, alerts]
  );
  const quoteNameFor = useCallback((id: string) => dynNames[id], [dynNames]);

  const pollQuotes = useCallback(async () => {
    if (quoteBusy.current || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    if (Date.now() - quoteLastAt.current < QUOTE_GAP_MS) return; // not twice within 2 s, however the ask came
    const ids = quoteIds();
    if (ids.length === 0) return;
    quoteBusy.current = true;
    quoteLastAt.current = Date.now();
    try {
      const res = await fetch(`/api/quotes?symbols=${ids.map(encodeURIComponent).join(",")}`);
      const data = res.ok ? ((await res.json()) as { source?: string; quotes?: Record<string, DynamicQuote> }) : null;
      if (!data || data.source !== "live" || !data.quotes) {
        quoteFailures.current += 1;
        // the feed did not answer: keep any price already held, and say "unavailable" only for symbols with none
        setDynState((prev) => {
          const next = { ...prev };
          for (const id of ids) if (!(liveRef.current[id] > 0)) next[id] = "unavailable";
          return next;
        });
        return;
      }
      quoteFailures.current = 0;
      const quotes = data.quotes;
      const receivedAt = Date.now();
      const got = ids.filter((id) => quotes[id]);
      const livePriced = got.filter((id) => quotes[id].state === "live" && (quotes[id].ltp ?? 0) > 0);
      const none = got.filter((id) => quotes[id].state !== "live");
      livePriced.forEach((id) => {
        quotedRef.current.add(id);
        quotedPriceRef.current[id] = quotes[id].ltp as number; // for a history that has not landed yet
      });
      none.forEach((id) => delete quotedPriceRef.current[id]); // no price now: none to put on a history either
      setDynState((prev) => {
        const next = { ...prev };
        got.forEach((id) => (next[id] = quotes[id].state));
        return next;
      });
      setQuoteAt((prev) => {
        const next = { ...prev };
        livePriced.forEach((id) => (next[id] = quotes[id].at ?? receivedAt));
        none.forEach((id) => delete next[id]);
        return next;
      });
      setDynNames((prev) => {
        const next = { ...prev };
        got.forEach((id) => {
          if (quotes[id].name) next[id] = quotes[id].name as string;
        });
        return next;
      });
      setLive((prev) => {
        const next = { ...prev };
        livePriced.forEach((id) => (next[id] = quotes[id].ltp as number));
        none.forEach((id) => delete next[id]); // no recent trades: no price, not a stale one
        return next;
      });
      setPrevClose((prev) => {
        const next = { ...prev };
        livePriced.forEach((id) => {
          if (quotes[id].prevClose > 0) next[id] = quotes[id].prevClose;
        });
        return next;
      });
      setLiveSource((prev) => {
        if (livePriced.every((id) => prev[id] === "live")) return prev;
        const next = { ...prev };
        livePriced.forEach((id) => (next[id] = "live"));
        return next;
      });
      setHistories((prev) => {
        const next = { ...prev };
        livePriced.forEach((id) => {
          const arr = next[id];
          if (!arr || arr.length === 0) return;
          const last = arr[arr.length - 1];
          const p = quotes[id].ltp as number;
          next[id] = [...arr.slice(0, -1), { ...last, close: p, high: Math.max(last.high, p), low: Math.min(last.low, p) }];
        });
        return next;
      });
    } catch {
      // keep the last known values; the next poll tries again
      quoteFailures.current += 1;
    } finally {
      quoteBusy.current = false;
    }
  }, [quoteIds]);

  /** Poll soon (at least QUOTE_GAP_MS after the last poll), once however many views ask in the same moment. */
  const scheduleQuotes = useCallback(() => {
    if (quoteTimer.current) return;
    const wait = Math.max(250, quoteLastAt.current + QUOTE_GAP_MS - Date.now());
    quoteTimer.current = setTimeout(() => {
      quoteTimer.current = null;
      void pollQuotes();
    }, wait);
  }, [pollQuotes]);

  const watchQuotes = useCallback(
    (owner: string, ids: string[]) => {
      if (ids.length > 0) watched.current.set(owner, ids);
      else watched.current.delete(owner);
      if (ids.length > 0) scheduleQuotes();
    },
    [scheduleQuotes]
  );

  const openOrderKey = openOrders.map((o) => o.symbol).join(",");
  const alertKey = alerts.map((a) => a.symbol).join(",");
  const heldKey = Object.keys(holdings).join(",");
  useEffect(() => {
    // what needs watching changed (a position, an order or an alert on one of these symbols): look soon
    scheduleQuotes();
  }, [openOrderKey, alertKey, heldKey, scheduleQuotes]);
  useEffect(() => {
    // a timer that is set again after every poll: the wait is the feed's own pace, longer after failures, and nothing is scheduled while the tab is hidden
    let loop: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const next = () => {
      if (loop) clearTimeout(loop);
      loop = null;
      if (stopped || document.visibilityState === "hidden") return;
      loop = setTimeout(async () => {
        loop = null;
        await pollQuotes();
        next();
      }, pollDelay(equityPollMs(isMarketOpen(new Date())), quoteFailures.current));
    };
    next();
    const visible = () => {
      if (document.visibilityState === "visible") {
        scheduleQuotes(); // back in the foreground: look now, not at the next tick
        next();
      } else if (loop) {
        clearTimeout(loop);
        loop = null;
      }
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      if (loop) clearTimeout(loop);
      document.removeEventListener("visibilitychange", visible);
      if (quoteTimer.current) clearTimeout(quoteTimer.current);
      quoteTimer.current = null;
    };
  }, [pollQuotes, scheduleQuotes]);

  const quoteStateOf = useCallback((id: string) => dynState[id], [dynState]);
  const quoteAtFor = useCallback((id: string) => quoteAt[id], [quoteAt]);

  // The chart's daily candles for a symbol the app does not chart on its own, fetched once when it is selected (the same /api/candles, with its
  // caching and limits). Until they arrive, or when they cannot be had, the chart has nothing to draw and says so: no invented history.
  const histRequested = useRef(new Set<string>());
  useEffect(() => {
    const requested = histRequested.current;
    if (!isOnDemandId(selected) || requested.has(selected)) return;
    requested.add(selected);
    let cancelled = false;
    let done = false;
    (async () => {
      try {
        const res = await fetch(`/api/candles?symbol=${encodeURIComponent(selected)}&interval=1D&range=1Y`);
        const data = res.ok ? await res.json() : null;
        if (cancelled || data?.source !== "live" || !Array.isArray(data.bars) || data.bars.length === 0) {
          requested.delete(selected); // try again the next time it is selected
          return;
        }
        const candles = (data.bars as number[][]).map((c) => ({
          t: Math.floor((c[0] + 19_800_000) / 86_400_000) * 86_400,
          open: c[1],
          high: c[2],
          low: c[3],
          close: c[4],
          volume: Number.isFinite(c[5]) ? c[5] : 0,
        }));
        // a quote that got here first goes on the last bar, as it would have had the history come first
        const p = quotedPriceRef.current[selected];
        if (p > 0) {
          const last = candles[candles.length - 1];
          candles[candles.length - 1] = { ...last, close: p, high: Math.max(last.high, p), low: Math.min(last.low, p) };
        }
        setHistories((prev) => ({ ...prev, [selected]: candles }));
        setRealHistory((prev) => ({ ...prev, [selected]: true }));
        setLiveSource((prev) => ({ ...prev, [selected]: "live" }));
        done = true;
      } catch {
        requested.delete(selected);
      }
    })();
    return () => {
      cancelled = true;
      if (!done) requested.delete(selected); // asked for, not answered: ask again if it is selected again
    };
  }, [selected]);


  /** Move resting orders into the history as cancelled/expired — they never filled. */
  const closeOrders = useCallback((orders: OpenOrder[], status: Exclude<OrderStatus, "filled">, reason?: string) => {
    if (orders.length === 0) return;
    const ids = new Set(orders.map((o) => o.id));
    setOpenOrders((cur) => cur.filter((o) => !ids.has(o.id)));
    setOrderLog((log) =>
      [
        ...orders.map((o) => ({
          id: newId(),
          symbol: o.symbol,
          side: o.side,
          qty: o.qty,
          price: o.limitPrice,
          mode: "limit" as const,
          orderType: o.orderType,
          status,
          expiryDate: o.expiryDate,
          time: new Date().toLocaleTimeString("en-IN"),
          date: istClock().date,
          reason,
        })),
        ...log,
      ].slice(0, ORDER_LOG_LIMIT)
    );
  }, []);

  const cancelOrder = useCallback(
    (id: number) => closeOrders(openOrdersRef.current.filter((o) => o.id === id), "cancelled"),
    [closeOrders]
  );

  const resetPaperAccount = useCallback(async (): Promise<boolean> => {
    // stop the autosave first: it must not write the old account back after the reset
    hydrated.current = false;
    try {
      const res = await fetch("/api/account/reset", { method: "POST" });
      if (!res.ok) {
        hydrated.current = true;
        return false;
      }
      window.location.reload();
      return true;
    } catch {
      hydrated.current = true;
      return false;
    }
  }, []);

  // A day LIMIT dies when the IST date turns; a GTD after its expiry date. Checked once the
  // saved orders have loaded, then every 30 s (the terminal can stay open across midnight).
  useEffect(() => {
    const sweep = () => {
      if (!hydrated.current) return;
      const today = istClock().date;
      closeOrders(openOrdersRef.current.filter((o) => isRestingOrderExpired(o, today)), "expired");
    };
    const first = setTimeout(sweep, 1500);
    const timer = setInterval(sweep, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [closeOrders]);

  const notify = useCallback(
    (text: string) => setToasts((t) => [...t, { id: newId(), text }]),
    []
  );

  useEffect(() => {
    closeGttRef.current = (o, status, text, reason) => {
      closeOrders([o], status, reason);
      notify(text);
    };
    // a stop-loss or target sold: the other order of its pair is cancelled, with the reason
    cancelPeersRef.current = (o, what) => {
      const peers = pairPeers(openOrdersRef.current, o);
      if (!peers.length) return;
      closeOrders(peers, "cancelled", `the other order of its pair (the ${what.toLowerCase()}) filled`);
      notify(`${peers.map((p) => stopLabel(p)).join(" and ")} on ${o.symbol} cancelled: your ${what.toLowerCase()} filled, and the two are one-cancels-the-other.`);
    };
    // a sale left fewer shares: the stop-loss and target orders are cut back to them (a pair together), and one left with none is cancelled
    capOrdersRef.current = (symbol, left) => {
      const r = capToHeld(openOrdersRef.current, symbol, left);
      const changes = r.changes.filter((c) => !firedOrders.current.has(c.id));
      if (!changes.length) return;
      const byId = new Map(changes.map((c) => [c.id, c]));
      const drop = openOrdersRef.current.filter((o) => byId.get(o.id)?.to === 0);
      const cut = changes.filter((c) => c.to > 0);
      if (drop.length) closeOrders(drop, "cancelled", "you no longer hold the shares");
      if (cut.length) setOpenOrders((cur) => cur.map((o) => (byId.get(o.id)?.to ? { ...o, qty: byId.get(o.id)!.to } : o)));
      const first = openOrdersRef.current.find((o) => byId.has(o.id));
      if (first) notify(cut.length ? `Your ${stopLabel(first).toLowerCase()} on ${symbol} was reduced to ${byId.get(first.id)!.to} to match the ${left} you now hold.` : `Your ${stopLabel(first).toLowerCase()} on ${symbol} was cancelled: you no longer hold the shares.`);
    };
  }, [closeOrders, notify]);

  /** Place a GTT / stop-loss order at the price now: it fires while the app is open, and the next visit checks the candles it missed. */
  const createGtt = useCallback(
    ({ symbol, side, qty, trigger }: { symbol: string; side: "buy" | "sell"; qty: number; trigger: number }, replaceId?: number): string | null => {
      const priceNow = liveRef.current[symbol];
      const old = replaceId == null ? undefined : openOrdersRef.current.find((o) => o.id === replaceId && o.orderType === "GTT");
      if (replaceId != null && !old) return "That GTT is no longer open: it may have triggered or been cancelled.";
      const contract = isContractId(symbol);
      if (!isTradableId(symbol) && !contract) return "Zestoxx cannot trade this symbol.";
      if (!(priceNow > 0)) return contract ? "There is no premium for this contract yet, so a GTT cannot be placed. Try again in a moment." : isDynamicEquity(symbol) ? "There is no live price for this symbol (no recent trades), so a GTT cannot be placed yet." : "There is no price for this symbol yet. Try again in a moment.";
      if (openOrdersRef.current.filter((o) => o.orderType === "GTT" && o !== old).length >= MAX_OPEN_GTT) return `You can have up to ${MAX_OPEN_GTT} open GTT orders. Cancel one first.`;
      const heldNow = holdingsRef.current[symbol]?.qty ?? 0;
      const err = gttError({ side, qty, trigger, priceNow, heldQty: heldNow, cash: cashRef.current });
      if (err) return err;
      // shares already set aside for other stop-loss and target orders cannot be promised twice
      if (side === "sell") {
        const over = oversellError({ qty, held: heldNow, reserved: reservedQty(openOrdersRef.current, symbol, old ? [old.id] : []), what: "sell" });
        if (over) return over;
      }
      const direction = triggerDirection(trigger, priceNow);
      if (old) closeOrders([old], "cancelled", "edited: replaced by a new order"); // an edit is a cancel and a new order: the old one stays in the history as cancelled
      // an edit of a stop-loss keeps its limit and its pair, if the new trigger is still a stop-loss
      const keep = old && old.side === side && old.trigger === direction ? { stopLimit: old.stopLimit != null && old.stopLimit <= trigger ? old.stopLimit : undefined, pairId: old.pairId } : old?.pairId ? { pairId: old.pairId } : {};
      setOpenOrders((cur) => [
        { id: newId(), symbol, side, qty, limitPrice: trigger, time: new Date().toLocaleTimeString("en-IN"), orderType: "GTT" as const, placedDate: istClock().date, trigger: direction, placedAtMs: Date.now(), ...keep },
        ...cur,
      ]);
      return null;
    },
    [closeOrders]
  );

  /**
   * A stop-loss and / or a target on shares held. Both given: they are a pair (one cancels the other, and they count once against the shares).
   * Only one given, while the other is already open on the same shares in the same quantity and not yet paired: the two are paired.
   * With `replaceId` it replaces that open order (an edit is a cancel and a new order) and keeps its pair.
   */
  const placeExit = useCallback(
    ({ symbol, qty, stop, target }: { symbol: string; qty: number; stop?: { trigger?: number; limit?: number | null; trail?: { by: "rupees" | "percent"; amount: number; tick: number } }; target?: { trigger: number } }, replaceId?: number): string | null => {
      const open = openOrdersRef.current;
      const old = replaceId == null ? undefined : open.find((o) => o.id === replaceId && o.orderType === "GTT" && o.side === "sell");
      if (replaceId != null && !old) return "That order is no longer open: it may have triggered or been cancelled.";
      if (!stop && !target) return "Enter a stop-loss or a target.";
      const contract = isContractId(symbol);
      if (!isTradableId(symbol) && !contract) return "Zestoxx cannot trade this symbol.";
      const priceNow = liveRef.current[symbol];
      if (!(priceNow > 0)) return contract ? "There is no premium for this contract yet, so a stop-loss or target cannot be placed. Try again in a moment." : isDynamicEquity(symbol) ? "There is no live price for this symbol (no recent trades), so a stop-loss or target cannot be placed yet." : "There is no price for this symbol yet. Try again in a moment.";
      const ignore = [old?.id, ...(old ? pairPeers(open, old).map((p) => p.id) : [])].filter((x): x is number => x != null);
      const held = holdingsRef.current[symbol]?.qty ?? 0;
      // the other leg: one already open on these shares (same quantity, not yet in a pair) is paired with the one placed now, and the two count once
      const lone = !(stop && target) ? open.find((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === symbol && !o.pairId && !ignore.includes(o.id) && o.qty === qty && (stop ? o.trigger === "above" : o.trigger === "below")) : undefined;
      const reserved = reservedQty(open, symbol, lone ? [...ignore, lone.id] : ignore);
      const limit = stop && stop.limit != null && Number.isFinite(stop.limit) ? stop.limit : null;
      // a trailing stop-loss: its first level is the price now less the trail (rounded down to the tick); replacing one keeps the highest price it has seen
      let stopTrigger = stop?.trigger ?? NaN;
      let trail: StopTrail | undefined;
      if (stop?.trail) {
        if (limit != null) return "A trailing stop-loss sells at the market once triggered, so it has no limit price.";
        const te = trailError({ by: stop.trail.by, amount: stop.trail.amount, price: priceNow, tick: stop.trail.tick });
        if (te) return te;
        const high = old?.trail ? Math.max(old.trail.high, priceNow) : priceNow;
        trail = { by: stop.trail.by, amount: stop.trail.amount, tick: stop.trail.tick, high, at: Date.now() };
        stopTrigger = trailLevel(trail, high);
      }
      if (stop) {
        const e = stopError({ qty, trigger: stopTrigger, limit, priceNow, held, reserved });
        if (e) return e;
      }
      if (target) {
        const e = targetError({ qty, trigger: target.trigger, priceNow, held, reserved });
        if (e) return e;
      }
      const count = open.filter((o) => o.orderType === "GTT" && !ignore.includes(o.id)).length + (stop ? 1 : 0) + (target ? 1 : 0);
      if (count > MAX_OPEN_GTT) return `You can have up to ${MAX_OPEN_GTT} open GTT orders. Cancel one first.`;
      const pairId = old?.pairId ?? (stop && target ? `p${Date.now()}${Math.floor(Math.random() * 1e6)}` : lone ? `p${Date.now()}${Math.floor(Math.random() * 1e6)}` : undefined);
      if (old) closeOrders([old], "cancelled", "edited: replaced by a new order");
      const stamp = Date.now();
      const base = { symbol, side: "sell" as const, qty, time: new Date().toLocaleTimeString("en-IN"), orderType: "GTT" as const, placedDate: istClock().date, placedAtMs: stamp, ...(pairId ? { pairId } : {}) };
      const made: OpenOrder[] = [];
      if (stop) made.push({ id: newId(), ...base, limitPrice: stopTrigger, trigger: "below", ...(limit != null ? { stopLimit: limit } : {}), ...(trail ? { trail } : {}) });
      if (target) made.push({ id: newId(), ...base, limitPrice: target.trigger, trigger: "above" });
      setOpenOrders((cur) => [...made, ...cur.map((o) => (lone && o.id === lone.id ? { ...o, pairId } : o))]);
      return null;
    },
    [closeOrders]
  );

  const setJournalEntry = useCallback((key: string, note: string, tags: string[]) => {
    setJournal((cur) => withEntry(cur, key, note, tags, Date.now()));
  }, []);

  const setNote = useCallback((symbol: string, text: string) => {
    setNotes((cur) => {
      const next = { ...cur };
      if (text.trim()) next[symbol] = text.slice(0, 500);
      else delete next[symbol];
      return next;
    });
  }, []);

  // On the first pass after the saved orders and the first prices are in: a GTT placed on an earlier visit could not be watched while the app
  // was shut. Ask for the candles since it was placed and fill it at the first one that crossed the trigger, saying the fill is simulated.
  //
  // It can never fill an order twice, and it is gentle on the candle feed:
  //   - one pass per page load (caughtUp), and only one tab at a time (a Web Lock; a second tab that is open at the same moment skips it);
  //   - an order is only filled if it is still open at that moment and no live tick has fired it (firedOrders), so a tick and the catch-up cannot both fill it;
  //   - the saved portfolio is replaced as a whole, so even two tabs that both filled it store one fill, never two;
  //   - one request per symbol (all that symbol's orders share it), at most GTT_CATCHUP_SYMBOLS symbols a pass, a second apart, and no new pass
  //     within GTT_CATCHUP_GAP_MS of the last one on this device (a reload loop cannot hammer the feed).
  const sessionStart = useRef(0);
  const caughtUp = useRef(false);
  useEffect(() => {
    sessionStart.current = Date.now();
    let tries = 0;
    const pass = async () => {
      const pending = openOrdersRef.current.filter((o) => o.orderType === "GTT" && o.placedAtMs && (o.workingSince ?? watchedFrom(o)) < sessionStart.current - 30_000 && o.trigger);
      const bySymbol = new Map<string, OpenOrder[]>();
      for (const o of pending) {
        if (!isTradableId(o.symbol) || SYMBOL_MAP[o.symbol]?.type === "crypto") continue;
        bySymbol.set(o.symbol, [...(bySymbol.get(o.symbol) ?? []), o]);
      }
      let n = 0;
      for (const [symbol, orders] of bySymbol) {
        if (n++ >= GTT_CATCHUP_SYMBOLS) break; // the rest wait for the next visit
        if (n > 1) await new Promise((r) => setTimeout(r, 1000));
        const earliest = Math.min(...orders.map((o) => o.workingSince ?? watchedFrom(o)));
        const win = catchUpWindow(earliest, Date.now());
        if (!win) continue;
        try {
          const res = await fetch(`/api/candles?symbol=${encodeURIComponent(symbol)}&interval=${win.interval}&range=${win.range}`);
          const data = res.ok ? await res.json() : null;
          if (data?.source !== "live" || !Array.isArray(data.bars)) continue; // no candles now: they stay open, and the next visit tries again
          const bars = (data.bars as number[][]).map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3] }));
          for (const o of orders) {
            // still open, and not fired by a live tick while the candles were on their way (the order in the list now, not the one asked about)
            const cur = openOrdersRef.current.find((x) => x.id === o.id);
            if (!cur || firedOrders.current.has(o.id)) continue;
            const type = typeOf(o.symbol);
            const d = decideCatchUp(cur, bars, { cash: cashRef.current, held: holdingsRef.current[o.symbol]?.qty ?? 0 });
            if (d.act === "none") continue;
            const date = new Date(d.t + 5.5 * 3_600_000).toISOString().slice(0, 10);
            const time = new Date(d.t).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
            if (d.act === "working") {
              // the stop-loss's trigger was crossed in the candles, but the price was under its limit: it does not sell there, and waits for the limit
              if (firedOrders.current.has(-o.id)) continue;
              firedOrders.current.add(-o.id);
              setOpenOrders((c2) => c2.map((x) => (x.id === o.id ? { ...x, workingSince: d.t } : x)));
              notify(`${stopLabel(o)} on ${o.symbol} was triggered while you were away (${time} candle on ${date}) but the price was under your limit of ${fmt(o.stopLimit ?? 0, type)}, so it did not sell. It waits, and sells at ${fmt(o.stopLimit ?? 0, type)} if the price comes back to it.`);
              continue;
            }
            firedOrders.current.add(o.id);
            if (d.act === "cancel") {
              closeOrders([o], "cancelled", d.reason);
              notify(`${stopLabel(o)} ${o.side} ${o.qty} ${o.symbol} was cancelled: it crossed its trigger while you were away, but ${d.reason}.`);
              continue;
            }
            for (const peer of pairPeers(openOrdersRef.current, o)) firedOrders.current.add(peer.id);
            fillOrder(o.symbol, o.side, o.qty, d.price, "GTT", { simulated: true, date, time });
            setOpenOrders((c2) => c2.filter((x) => x.id !== o.id));
            notify(`${stopLabel(o)} filled (simulated): ${o.side} ${o.qty} ${o.symbol} @ ${fmt(d.price, type)}. ${d.note[0].toUpperCase()}${d.note.slice(1)} in the ${time} candle on ${date} (trigger ${fmt(o.limitPrice, type)}${o.stopLimit != null ? `, limit ${fmt(o.stopLimit, type)}` : ""}). Zestoxx cannot watch prices while it is closed, so this fill is worked out from the candles.${o.trail ? " A trailing stop moves only while Zestoxx is open, so it stayed at its last level while you were away." : ""}`);
            cancelPeersRef.current(o, stopLabel(o));
          }
        } catch {
          // candles not reachable: the orders stay open for the next visit
        }
      }
    };
    const timer = setInterval(async () => {
      if (caughtUp.current) return;
      if (!hydrated.current || !feedSettled.current) {
        if (++tries > 30) clearInterval(timer);
        return;
      }
      caughtUp.current = true;
      clearInterval(timer);
      if (!openOrdersRef.current.some((o) => o.orderType === "GTT")) return;
      // one tab at a time, and not again so soon after the last pass on this device (a reload loop): see catchUpOnce
      await catchUpOnce(
        {
          locks: (navigator as Navigator & { locks?: CatchUpEnv["locks"] }).locks,
          readStamp: () => {
            try {
              return Number(window.localStorage.getItem(GTT_CATCHUP_KEY) ?? 0);
            } catch {
              return 0; // storage blocked: no memory of the last pass, so the lock and the once-per-load rule are what limit it
            }
          },
          writeStamp: (ms) => {
            try {
              window.localStorage.setItem(GTT_CATCHUP_KEY, String(ms));
            } catch {
              // see above
            }
          },
          now: () => Date.now(),
        },
        pass
      );
    }, 2000);
    return () => clearInterval(timer);
  }, [closeOrders, fillOrder, notify]);


  const moveInList = useCallback((list: string, symbol: string, direction: -1 | 1) => {
    const move = (arr: string[]) => {
      const i = arr.indexOf(symbol);
      const j = i + direction;
      if (i < 0 || j < 0 || j >= arr.length) return arr;
      const next = [...arr];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    };
    if (list === PRIMARY_LIST) setWatchlist(move);
    else setLists((cur) => cur.map((l) => (l.name === list ? { ...l, symbols: move(l.symbols) } : l)));
  }, []);

  const runSips = useCallback(() => {
    // Never buy at the seed prices `live` starts with — wait for the first real answer.
    if (!hydrated.current || !feedSettled.current) return;
    const now = istClock();
    const due = sipsRef.current.filter((p) => p.status === "active" && isSipExecutable(p.nextDate, now));
    if (due.length === 0) return;

    let cashLeft = cashRef.current;
    const patches = new Map<number, Partial<SipPlan>>();
    for (const p of due) {
      const price = liveRef.current[p.symbol];
      if (!(price > 0)) continue; // no price yet — try again on the next pass
      // Advance first: an installment is run once, and missed ones are skipped, not stacked.
      const nextDate = nextSipDate(p, now.date);
      const { qty, cost } = sipFill(p.amount, price);
      if (qty < 1) {
        notify(`SIP skipped: ${fmtINR(p.amount)} doesn't buy a whole ${p.symbol} share at ${fmt(price, "stock")}.`);
        patches.set(p.id, { nextDate });
      } else if (cost > cashLeft) {
        notify(`SIP skipped: not enough virtual cash for ${p.symbol}.`);
        patches.set(p.id, { nextDate });
      } else {
        cashLeft -= cost;
        fillOrder(p.symbol, "buy", qty, price, "SIP");
        notify(`SIP bought ${qty} ${p.symbol} @ ${fmt(price, "stock")}`);
        patches.set(p.id, { nextDate, installments: p.installments + 1 });
      }
    }
    if (patches.size === 0) return;
    // Update the ref immediately so an overlapping pass can't run the same installment twice.
    sipsRef.current = sipsRef.current.map((p) => (patches.has(p.id) ? { ...p, ...patches.get(p.id) } : p));
    setSips(sipsRef.current);
  }, [fillOrder, notify]);

  useEffect(() => {
    const first = setTimeout(runSips, 2500);
    const timer = setInterval(runSips, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [runSips]);

  const createSip = useCallback(({ symbol, amount, frequency, startDate }: NewSip): string | null => {
    if (SYMBOL_MAP[symbol]?.type !== "stock") return "Stock SIPs are available for stocks only.";
    const err = sipError({ amount, startDate }, istClock().date, sipsRef.current.length);
    if (err) return err;
    setSips((cur) => [
      ...cur,
      {
        id: newId(),
        symbol,
        amount,
        frequency,
        nextDate: startDate,
        anchorDay: Number(startDate.slice(8)),
        status: "active",
        installments: 0,
        createdAt: new Date().toLocaleDateString("en-IN"),
      },
    ]);
    return null;
  }, []);

  const setSipStatus = useCallback((id: number, status: SipStatus) => {
    const today = istClock().date;
    setSips((cur) =>
      cur.map((p) => {
        if (p.id !== id) return p;
        // Resuming never back-fills: if the due date slipped past, jump to the next one.
        const nextDate = status === "active" && p.nextDate < today ? nextSipDate(p, today) : p.nextDate;
        return { ...p, status, nextDate };
      })
    );
  }, []);
  const cancelSip = useCallback((id: number) => setSips((cur) => cur.filter((p) => p.id !== id)), []);

  const exitPosition = useCallback(
    (id: string) => {
      const qty = holdings[id]?.qty ?? 0;
      const price = live[id];
      if (!(qty > 0)) return;
      // a paper market exit fills at the real last price only; with none there is no fill, and it says so
      if (!(price > 0)) {
        notify(`There is no live price for ${displayName(id)} right now, so it cannot be sold at the market. Try again when its price shows.`);
        return;
      }
      fillOrder(id, "sell", qty, price);
    },
    [holdings, live, fillOrder, notify]
  );

  const addToWatchlist = useCallback(
    (id: string): string | null => {
      // any NSE stock or ETF (and the built-in indices and crypto) may be in the main list, and any other index as a quote-only row: its row opens
      // a quote sheet on a phone, and on a computer it is not selectable, because Zestoxx has no chart or order form for it
      if (!isTradableId(id) && !isIndexSymbol(id)) return "That is not an NSE stock, ETF or index Zestoxx can list.";
      if (watchlist.includes(id)) return null;
      if (watchlist.length >= MAX_SYMBOLS_PER_LIST) return `A watchlist holds up to ${MAX_SYMBOLS_PER_LIST} symbols.`;
      setWatchlist((w) => (w.includes(id) ? w : [...w, id]));
      return null;
    },
    [watchlist]
  );
  const removeFromWatchlist = useCallback(
    (id: string) => {
      setWatchlist((w) => {
        const rest = w.filter((x) => x !== id);
        // the terminal's chart follows a symbol it can chart: never a quote-only index row
        const next = rest.find(isTradableId);
        if (selectedRef.current === id && next) setSelected(next);
        return rest;
      });
    },
    [setSelected]
  );
  const resetWatchlist = useCallback(() => setWatchlist([...STARTER_WATCHLIST]), []);

  const createList = useCallback(
    (name: string, symbols: string[] = []): string | null => {
      const err = listNameError(name, lists.map((l) => l.name));
      if (err) return err;
      setLists((cur) => [...cur, { name: name.trim(), symbols: [...new Set(symbols)].slice(0, MAX_SYMBOLS_PER_LIST) }]);
      return null;
    },
    [lists]
  );
  const deleteList = useCallback((name: string) => setLists((cur) => cur.filter((l) => l.name !== name)), []);
  const addToList = useCallback(
    (name: string, symbol: string): string | null => {
      const list = lists.find((l) => l.name === name);
      if (!list) return "That watchlist no longer exists.";
      if (list.symbols.includes(symbol)) return `${symbol} is already in ${name}.`;
      if (list.symbols.length >= MAX_SYMBOLS_PER_LIST) return `A watchlist holds up to ${MAX_SYMBOLS_PER_LIST} symbols.`;
      setLists((cur) => cur.map((l) => (l.name === name ? { ...l, symbols: [...l.symbols, symbol] } : l)));
      return null;
    },
    [lists]
  );
  const removeFromList = useCallback(
    (name: string, symbol: string) =>
      setLists((cur) => cur.map((l) => (l.name === name ? { ...l, symbols: l.symbols.filter((x) => x !== symbol) } : l))),
    []
  );

  const addToAnyList = useCallback(
    (list: string, symbol: string): string | null => {
      if (list !== PRIMARY_LIST) return addToList(list, symbol);
      if (watchlist.includes(symbol)) return `${symbol} is already in My Watchlist.`;
      return addToWatchlist(symbol);
    },
    [addToList, addToWatchlist, watchlist]
  );
  const removeFromAnyList = useCallback(
    (list: string, symbol: string) => (list === PRIMARY_LIST ? removeFromWatchlist(symbol) : removeFromList(list, symbol)),
    [removeFromList, removeFromWatchlist]
  );

  /**
   * Reference close for the day-change ("Chg %"). Live symbols use the real previous
   * close from their feed (Upstox `cp` / crypto 24h-ago); simulated symbols use the
   * prior candle in their generated history. Falls back so this never divides by 0.
   */
  const prevCloseFor = useCallback(
    (id: string): number => {
      const feed = prevClose[id];
      if (typeof feed === "number" && feed > 0) return feed;
      const h = histories[id];
      return h?.[h.length - 2]?.close ?? h?.[0]?.open ?? live[id] ?? 0;
    },
    [prevClose, histories, live]
  );

  const hasFeedQuote = useCallback((id: string): boolean => (prevClose[id] ?? 0) > 0, [prevClose]);
  const hasRealHistory = useCallback((id: string): boolean => realHistory[id] === true, [realHistory]);

  /** Day-change % for a symbol: (price − previous close) / previous close. */
  const chgFor = useCallback(
    (id: string): number => {
      const pc = prevCloseFor(id);
      const p = live[id];
      return pc > 0 && typeof p === "number" ? ((p - pc) / pc) * 100 : 0;
    },
    [prevCloseFor, live]
  );

  const sym = infoFor(selected, dynNames[selected]);
  const price = live[selected];
  const chg = chgFor(selected);

  const value: ZestoxxContextValue = {
    watchlist,
    selected,
    setSelected,
    histories,
    live,
    liveSource,
    cash,
    holdings,
    orderLog,
    openOrders,
    compareWith,
    setCompareWith,
    alerts,
    setAlerts,
    toasts,
    dismissToast,
    notify,
    formula,
    setFormula,
    sym,
    price,
    chg,
    chgFor,
    prevCloseFor,
    hasFeedQuote,
    hasRealHistory,
    setActiveView,
    onTrade,
    placeOrder,
    tradeContract,
    onAddAlert,
    cancelOrder,
    createGtt,
    placeExit,
    notes,
    setNote,
    journal,
    setJournalEntry,
    watchQuotes,
    quoteStateOf,
    quoteAtFor,
    sharedQuoteIds,
    quoteNameFor,
    addToAnyList,
    removeFromAnyList,
    moveInList,
    resetPaperAccount,
    sips,
    createSip,
    setSipStatus,
    cancelSip,
    exitPosition,
    addToWatchlist,
    removeFromWatchlist,
    resetWatchlist,
    lists,
    createList,
    deleteList,
    addToList,
    removeFromList,
  };

  return <ZestoxxContext.Provider value={value}>{children}</ZestoxxContext.Provider>;
}
