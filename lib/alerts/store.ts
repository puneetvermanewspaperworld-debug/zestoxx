import { checkCandles, checkPrice, problemWith, type PriceNow } from "./evaluate";
import { levelOfPriceAlert, sideOfPriceAlert } from "@/lib/price-alert";
import type { PriceAlert } from "@/lib/types";
import type { Alert, AlertSpec, AlertStatus, Fired } from "./types";
import { isCandleKind } from "./types";
import type { FrameId } from "@/lib/technicals/frames";
import type { TBar } from "@/lib/technicals/indicators";

/**
 * The alerts of this device. They live in this browser's localStorage under one key, and nowhere else: no request, no account, no database. Every read
 * and write is guarded: a browser that refuses storage (private mode, a full disk, a policy) keeps the alerts for this visit in memory instead, and
 * nothing throws. React reads them through `useAlerts` (lib/alerts/useAlerts.ts); this module has no React in it, so it is easy to test.
 */
export const ALERTS_KEY = "zestoxx:alerts:v1";
/** the most alerts kept (waiting, paused and fired together): a new one is refused past this */
export const MAX_ALERTS = 60;

const STATUSES: AlertStatus[] = ["active", "paused", "triggered"];
const SIDES = ["above", "below"];
const DIRS = ["up", "down", "either"];
const PAIRS = ["5-20", "50-200"];
const FRAMES = ["1m", "3m", "5m", "10m", "15m", "30m", "1h", "1D"];
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const armed = (n: unknown): boolean => n === null || finite(n);

function validSpec(s: unknown): s is AlertSpec {
  if (!s || typeof s !== "object") return false;
  const o = s as Record<string, unknown>;
  switch (o.kind) {
    case "level":
      return SIDES.includes(o.side as string) && finite(o.level) && o.level > 0;
    case "move":
      return DIRS.includes(o.dir as string) && finite(o.pct) && o.pct > 0 && (o.basis === "day" || o.basis === "set") && (o.ref === null || finite(o.ref));
    case "sma":
      return PAIRS.includes(o.pair as string) && SIDES.includes(o.side as string) && FRAMES.includes(o.frame as string) && armed(o.armedT);
    case "rsi":
      return SIDES.includes(o.side as string) && finite(o.level) && FRAMES.includes(o.frame as string) && armed(o.armedT);
    case "breakout":
      return DIRS.includes(o.dir as string) && FRAMES.includes(o.frame as string) && armed(o.armedT);
    default:
      return false;
  }
}

function validAlert(a: unknown): a is Alert {
  if (!a || typeof a !== "object") return false;
  const o = a as Record<string, unknown>;
  const f = o.fired as Record<string, unknown> | undefined;
  return (
    typeof o.id === "string" &&
    typeof o.symbol === "string" &&
    o.symbol.length > 0 &&
    finite(o.createdAt) &&
    STATUSES.includes(o.status as AlertStatus) &&
    typeof o.seen === "boolean" &&
    (o.via === undefined || o.via === "account") &&
    validSpec(o.spec) &&
    (f === undefined || (finite(f.at) && finite(f.price) && typeof f.text === "string"))
  );
}

/** What is in storage now, with anything that does not look like an alert left out (a hand-edited or older value never breaks the page). */
export function readStored(): Alert[] {
  try {
    const raw = window.localStorage.getItem(ALERTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(validAlert).slice(0, MAX_ALERTS) : [];
  } catch {
    return [];
  }
}

const EMPTY: readonly Alert[] = Object.freeze([]);
let cache: Alert[] | null = null;
const listeners = new Set<() => void>();
let wired = false;

const emit = () => listeners.forEach((l) => l());

/** The alerts now. The same array until something changes, so a React hook can compare it. */
export function getAlerts(): readonly Alert[] {
  if (typeof window === "undefined") return EMPTY;
  return (cache ??= readStored());
}

export const getServerAlerts = (): readonly Alert[] => EMPTY;

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (!wired && typeof window !== "undefined") {
    wired = true;
    // another tab of this browser changed them
    window.addEventListener("storage", (e) => {
      if (e.key === ALERTS_KEY || e.key === null) {
        cache = null;
        emit();
      }
    });
  }
  return () => listeners.delete(fn);
}

function commit(next: Alert[]): void {
  cache = next;
  try {
    window.localStorage.setItem(ALERTS_KEY, JSON.stringify(next));
  } catch {
    /* storage refused: they are kept in memory for this visit */
  }
  emit();
}

/** Forget what was read (tests, and a page that has been told storage changed under it). */
export function resetCache(): void {
  cache = null;
  emit();
}

const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export type Added = { ok: true; alert: Alert } | { ok: false; reason: string };

/**
 * Make an alert. Refused, with the reason, when it would fire at once, when it has nothing to measure from, or when there are too many already.
 * `now` is what the app holds for the symbol right now; `lastBarT` is the start of the last closed bar when the candles are in view (a candle alert
 * is armed from there; otherwise it arms itself the first time the Technicals page shows candles for it).
 */
export function addAlert(symbol: string, spec: AlertSpec, now: PriceNow, lastBarT: number | null = null, at: number = Date.now()): Added {
  if (getAlerts().length >= MAX_ALERTS) return { ok: false, reason: `You have ${MAX_ALERTS} alerts, the most that are kept. Delete some first.` };
  const problem = problemWith(symbol, spec, now);
  if (problem) return { ok: false, reason: problem };
  let s: AlertSpec = spec;
  if (s.kind === "move" && s.basis === "set") s = { ...s, ref: now.price };
  if (isCandleKind(s.kind)) s = { ...s, armedT: lastBarT } as AlertSpec;
  const alert: Alert = { id: newId(), symbol, createdAt: at, status: "active", spec: s, seen: true };
  commit([alert, ...getAlerts()]);
  return { ok: true, alert };
}

const update = (id: string, f: (a: Alert) => Alert): void => {
  const cur = getAlerts();
  if (!cur.some((a) => a.id === id)) return;
  commit(cur.map((a) => (a.id === id ? f(a) : a)));
};

export function removeAlert(id: string): void {
  const cur = getAlerts();
  if (cur.some((a) => a.id === id)) commit(cur.filter((a) => a.id !== id));
}

export function clearTriggered(): void {
  const cur = getAlerts();
  if (cur.some((a) => a.status === "triggered")) commit(cur.filter((a) => a.status !== "triggered"));
}

/** Put an alert back to watching (after a pause, or after it fired). Refused when it would fire at once, with the reason. */
export function arm(id: string, now: PriceNow): { ok: true } | { ok: false; reason: string } {
  const a = getAlerts().find((x) => x.id === id);
  if (!a) return { ok: false, reason: "That alert is no longer there." };
  // the record of an account alert that fired is put back by making a new account alert (the list does that), never by watching it here
  if (a.via) return { ok: false, reason: "This alert is saved with your account: set it again from the list." };
  const problem = problemWith(a.symbol, a.spec, now);
  if (problem) return { ok: false, reason: problem };
  update(id, (x) => {
    let spec = x.spec;
    if (spec.kind === "move" && spec.basis === "set") spec = { ...spec, ref: now.price };
    if (isCandleKind(spec.kind)) spec = { ...spec, armedT: null } as AlertSpec;
    const { fired: _fired, ...rest } = x;
    void _fired;
    return { ...rest, spec, status: "active", seen: true };
  });
  return { ok: true };
}

export function pause(id: string): void {
  update(id, (a) => (a.status === "active" ? { ...a, status: "paused" } : a));
}

/**
 * An alert fires once: this turns it from watching to triggered, and says whether IT did (false when it was already fired, paused or gone, so a second
 * check in the same moment never makes a second message).
 */
export function fire(id: string, fired: Fired): boolean {
  const a = getAlerts().find((x) => x.id === id);
  if (!a || a.status !== "active") return false;
  update(id, (x) => ({ ...x, status: "triggered", fired, seen: false }));
  return true;
}

/** the id the record of an account alert that fired is kept under: one record per account alert, however many times the fire is noticed */
export const accountRecordId = (accountId: number | string): string => `acct-${accountId}`;

/**
 * Keep the record of a price alert saved with the account that has just fired: the real price and the real time. The account's own alert is removed
 * by the app's own check, exactly as before; this only remembers that it fired, on this device, so it can be listed with the others. Nothing is
 * recorded without a real price (the same rule the alert itself fires by), and a second call for the same alert records nothing more.
 */
export function recordAccountFire(a: PriceAlert, price: number | null, at: number = Date.now()): boolean {
  const id = accountRecordId(a.id);
  if (getAlerts().some((x) => x.id === id)) return false;
  const probe: Alert = { id, symbol: a.symbol, createdAt: at, status: "active", seen: false, via: "account", spec: { kind: "level", side: sideOfPriceAlert(a), level: levelOfPriceAlert(a) } };
  const fired = checkPrice(probe, { price, prevClose: null }, at);
  if (!fired) return false;
  let cur = [...getAlerts()];
  if (cur.length >= MAX_ALERTS) {
    // full: the oldest fired one makes room; with none to drop the record is not kept (the message was shown, and the alert left the account as before)
    const oldest = cur.filter((x) => x.status === "triggered").sort((x, y) => (x.fired?.at ?? 0) - (y.fired?.at ?? 0))[0];
    if (!oldest) return false;
    cur = cur.filter((x) => x.id !== oldest.id);
  }
  commit([{ ...probe, status: "triggered", fired }, ...cur]);
  return true;
}

/** A candle alert that has seen candles starts watching from the last closed bar it saw. */
export function armFrom(id: string, barT: number): void {
  update(id, (a) => {
    const s = a.spec;
    return s.kind !== "move" && s.kind !== "level" && s.armedT === null ? { ...a, spec: { ...s, armedT: barT } } : a;
  });
}

export function markAllSeen(): void {
  const cur = getAlerts();
  if (cur.some((a) => !a.seen)) commit(cur.map((a) => (a.seen ? a : { ...a, seen: true })));
}

/**
 * Check the alerts of one symbol and time frame against the candles the Technicals page has loaded. Returns the sentences of those that fired (each once).
 * `closed` is the page's closed bars: the bar still forming is not in it.
 */
export function checkAgainstCandles(symbol: string, frame: FrameId, closed: readonly TBar[], at: number = Date.now()): string[] {
  const out: string[] = [];
  for (const a of getAlerts()) {
    if (a.symbol !== symbol || a.status !== "active" || !isCandleKind(a.spec.kind)) continue;
    const r = checkCandles(a, closed, frame, at);
    if (r.armedT !== null) armFrom(a.id, r.armedT);
    else if (r.fired && fire(a.id, r.fired)) out.push(r.fired.text);
  }
  return out;
}
