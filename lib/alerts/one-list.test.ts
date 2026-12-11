import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildList, SOURCE_LABEL } from "./list";
import { ALERTS_KEY, accountRecordId, addAlert, arm, clearTriggered, fire, getAlerts, markAllSeen, readStored, recordAccountFire, removeAlert, resetCache } from "./store";
import { ACCOUNT_LABEL, ACCOUNT_NOTE, DEVICE_LABEL, ONLY_WHILE_OPEN } from "./text";
import type { Alert } from "./types";
import { newPriceAlert } from "../price-alert";
import type { PriceAlert } from "../types";

/* One list for the two kinds of alert: the price alerts saved with the account, and the alerts of this device. */
const mem = new Map<string, string>();
const fake = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
(globalThis as unknown as { window: unknown }).window = { localStorage: fake, addEventListener: () => {} };
const wipe = () => {
  mem.clear();
  resetCache();
};

const NOW = { price: 1500, prevClose: 1490 };
const AT = Date.UTC(2026, 10, 11, 8, 30);
const acct = (o: Partial<PriceAlert> = {}): PriceAlert => ({ ...newPriceAlert("RELIANCE", "above", 1600, 11, "10:00:00 am"), ...o });

/* ---------------------------------------------------------------- one list ---- */
test("the list holds both kinds, each labelled with where it is kept", () => {
  wipe();
  const made = addAlert("TCS", { kind: "move", dir: "up", pct: 2, basis: "day", ref: null }, NOW);
  assert.ok(made.ok);
  const { waiting, fired } = buildList(getAlerts(), [acct(), acct({ id: 12, symbol: "INFY", condition: "below", target: 1400 })]);
  assert.equal(fired.length, 0);
  assert.deepEqual(waiting.map((r) => [r.symbol, r.source]), [["RELIANCE", "account"], ["INFY", "account"], ["TCS", "device"]]);
  assert.equal(SOURCE_LABEL.account, "Saved to your account");
  assert.equal(SOURCE_LABEL.device, "This device only");
  assert.equal(ACCOUNT_LABEL, SOURCE_LABEL.account);
  assert.equal(DEVICE_LABEL, SOURCE_LABEL.device);
  assert.equal(waiting[0].phrase, "the price goes above ₹1,600.00");
  assert.equal(waiting[1].phrase, "the price goes below ₹1,400.00");
  assert.equal(waiting[2].phrase, "the price rises 2% from the previous close");
  assert.equal(new Set(waiting.map((r) => r.key)).size, 3, "keys are unique");
});

test("each kind has only the actions it can really do", () => {
  wipe();
  assert.ok(addAlert("TCS", { kind: "level", side: "above", level: 4300 }, { price: 4200, prevClose: 4100 }).ok);
  const mine = getAlerts()[0];
  fire(mine.id, { at: AT, price: 4301, text: "Your alert fired: TCS is above ₹4,300.00, at ₹4,301.00." });
  assert.ok(addAlert("INFY", { kind: "level", side: "above", level: 2000 }, { price: 1900, prevClose: 1890 }).ok);
  const paused = getAlerts()[0];
  const { waiting, fired } = buildList(getAlerts(), [acct()]);
  const [account] = waiting;
  const device = waiting.find((r) => r.source === "device")!;
  assert.deepEqual(account.actions, { pause: false, resume: false, rearm: false, edit: true, delete: true }, "an account alert has no pause: it is not offered");
  assert.deepEqual(device.actions, { pause: true, resume: false, rearm: false, edit: false, delete: true });
  assert.deepEqual(fired[0].actions, { pause: false, resume: false, rearm: true, edit: false, delete: true });
  // paused: resume instead of pause
  const pausedRow = buildList(getAlerts().map((a) => (a.id === paused.id ? { ...a, status: "paused" as const } : a)), []).waiting.find((r) => r.deviceId === paused.id)!;
  assert.deepEqual(pausedRow.actions, { pause: false, resume: true, rearm: false, edit: false, delete: true });
});

test("the triggered section holds the fired alerts of both kinds, the latest first, with the real price and time", () => {
  wipe();
  assert.ok(addAlert("TCS", { kind: "level", side: "above", level: 4300 }, { price: 4200, prevClose: 4100 }).ok);
  fire(getAlerts()[0].id, { at: AT, price: 4301, text: "Your alert fired: TCS is above ₹4,300.00, at ₹4,301.00." });
  assert.equal(recordAccountFire(acct({ id: 5 }), 1612.5, AT + 60_000), true);
  const { waiting, fired } = buildList(getAlerts(), []);
  assert.equal(waiting.length, 0);
  assert.deepEqual(fired.map((r) => [r.symbol, r.source, r.fired!.price, r.fired!.at]), [
    ["RELIANCE", "account", 1612.5, AT + 60_000],
    ["TCS", "device", 4301, AT],
  ]);
  assert.match(fired[0].fired!.text, /^Your alert fired: RELIANCE is above ₹1,600\.00, at ₹1,612\.50\.$/);
  assert.match(fired[0].firedLine!, /^Fired at \d\d:\d\d on \d{1,2} Nov 2026 · price ₹1,612\.50$/);
  assert.equal(fired[0].record, true);
  assert.equal(fired[1].record, false);
});

/* ------------------------------------------------- a fired account alert ---- */
test("a fired account alert leaves a record on this device: once, unseen (so the badge counts it), kept across a reload", () => {
  wipe();
  const a = acct({ id: 7 });
  assert.equal(recordAccountFire(a, 1610, AT), true);
  assert.equal(recordAccountFire(a, 1611, AT + 1000), false, "the same alert is recorded once, however many times the fire is noticed");
  const [rec] = getAlerts();
  assert.equal(rec.id, accountRecordId(7));
  assert.deepEqual({ status: rec.status, seen: rec.seen, via: rec.via }, { status: "triggered", seen: false, via: "account" });
  assert.equal(getAlerts().filter((x) => x.status === "triggered" && !x.seen).length, 1, "what the Explore badge counts");
  resetCache();
  assert.equal(readStored().length, 1, "it is in storage, so it survives a reload");
  assert.equal(readStored()[0].via, "account");
  markAllSeen();
  assert.equal(getAlerts()[0].seen, true);
});

test("nothing is recorded, and nothing fires, without a real price", () => {
  wipe();
  for (const bad of [null, 0, -5, NaN, Infinity]) assert.equal(recordAccountFire(acct({ id: 1 }), bad as number | null, AT), false, `price ${bad}`);
  assert.equal(recordAccountFire(acct({ id: 2 }), 1599.99, AT), false, "a price that has not reached the level");
  assert.deepEqual(getAlerts(), []);
  assert.equal(mem.has(ALERTS_KEY), false);
  assert.equal(recordAccountFire(acct({ id: 3, condition: "below", target: 1400 }), 1399, AT), true);
  assert.equal(recordAccountFire(acct({ id: 4, condition: "below", target: 1400 }), 1401, AT), false);
});

test("a record never watches: it cannot be put back by the device engine, and Clear triggered and Delete remove it", () => {
  wipe();
  assert.equal(recordAccountFire(acct({ id: 9 }), 1700, AT), true);
  const id = accountRecordId(9);
  const r = arm(id, NOW);
  assert.equal(r.ok, false);
  assert.equal(getAlerts()[0].status, "triggered", "still only a record");
  assert.equal(fire(id, { at: AT, price: 1, text: "x" }), false);
  clearTriggered();
  assert.deepEqual(getAlerts(), []);
  assert.equal(recordAccountFire(acct({ id: 10 }), 1700, AT), true);
  removeAlert(accountRecordId(10));
  assert.deepEqual(getAlerts(), []);
});

test("a full store makes room for a new record by dropping the oldest fired one, and keeps what is still watching", () => {
  wipe();
  const seed: Alert[] = Array.from({ length: 60 }, (_, i) => ({
    id: `s${i}`,
    symbol: "RELIANCE",
    createdAt: i,
    status: i < 5 ? "triggered" : "active",
    seen: true,
    spec: { kind: "level", side: "above", level: 2000 + i },
    ...(i < 5 ? { fired: { at: 1000 + i, price: 2000, text: "x" } } : {}),
  }));
  mem.set(ALERTS_KEY, JSON.stringify(seed));
  resetCache();
  assert.equal(recordAccountFire(acct({ id: 50 }), 1700, AT), true);
  const ids = getAlerts().map((a) => a.id);
  assert.equal(ids.length, 60);
  assert.equal(ids.includes("s0"), false, "the oldest fired one went");
  assert.equal(ids.filter((i) => i.startsWith("s")).length, 59);
  // nothing fired to drop: the record is not kept, and nothing watching is lost
  wipe();
  mem.set(ALERTS_KEY, JSON.stringify(seed.map((a) => ({ ...a, status: "active", fired: undefined }))));
  resetCache();
  assert.equal(recordAccountFire(acct({ id: 51 }), 1700, AT), false);
  assert.equal(getAlerts().length, 60);
});

test("old stored alerts without the new field read back exactly as they were; a bad value is left out", () => {
  wipe();
  const old: Alert = { id: "o1", symbol: "TCS", createdAt: 1, status: "active", seen: true, spec: { kind: "level", side: "above", level: 4300 } };
  mem.set(ALERTS_KEY, JSON.stringify([old, { ...old, id: "o2", via: "nonsense" }]));
  resetCache();
  assert.deepEqual(readStored(), [old]);
  assert.equal(mem.get(ALERTS_KEY)!.includes("via"), true, "reading changes nothing in storage");
});

/* ------------------------------------------- nothing is migrated or added ---- */
test("the account alert keeps its stored shape: a new one is built exactly as the older Set alert screen built it", () => {
  const a = newPriceAlert("RELIANCE", "below", 1400, 99, "10:00:00 am");
  assert.deepEqual(a, { id: 99, symbol: "RELIANCE", condition: "below", target: 1400, createdAt: "10:00:00 am" });
  const rows = buildList([], [a]).waiting;
  assert.equal(rows[0].accountId, 99);
});

test("the list adds no network call and no new table: its modules import no fetch, no server code and no database", () => {
  const files = ["lib/alerts/list.ts", "lib/alerts/store.ts", "lib/alerts/evaluate.ts", "lib/price-alert.ts", "components/views/MyAlertsView.tsx", "components/alerts/AlertSetup.tsx"];
  for (const f of files) {
    const src = fs.readFileSync(path.join(process.cwd(), f), "utf8");
    assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|navigator\.serviceWorker|PushManager|Notification\./, `${f}: no request, no push`);
    assert.doesNotMatch(src, /prisma|@prisma|\$queryRaw|\$executeRaw/i, `${f}: no database`);
  }
  const schema = fs.readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");
  assert.equal(schema.match(/^model\s+\w*Alert\w*\s*\{/gm)?.length, 1, "only the one alerts table the account already had");
});

/* ------------------------------------------------------------- the words ---- */
test("the setup and the list say where each kind is kept, in plain words, with no buy or sell language", () => {
  assert.match(ACCOUNT_NOTE, /every device you sign in on/);
  assert.match(ACCOUNT_NOTE, /only while Zestoxx is open/);
  assert.equal(ONLY_WHILE_OPEN, "Alerts work only while Zestoxx is open on this device.");
  for (const s of [ACCOUNT_NOTE, ONLY_WHILE_OPEN, ACCOUNT_LABEL, DEVICE_LABEL]) assert.doesNotMatch(s, /\b(buy|sell|entry|recommend(ed|ation)?s?)\b/i);
});

test("the old places are gone: Orders → Alerts and /app/alerts lead to the one list; the old list components are removed", () => {
  const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
  assert.match(read("app/app/alerts/page.tsx"), /redirect\("\/app\/my-alerts"\)/);
  const orders = read("components/phone/PhoneOrders.tsx");
  assert.match(orders, /router\.replace\("\/app\/my-alerts"\)/);
  assert.match(orders, /router\.push\("\/app\/my-alerts"\)/);
  assert.equal(fs.existsSync(path.join(process.cwd(), "components/views/AlertsView.tsx")), false);
  assert.equal(fs.existsSync(path.join(process.cwd(), "components/phone/PhoneAlerts.tsx")), false);
  assert.doesNotMatch(read("components/nav.tsx"), /href: "\/app\/alerts"/);
  // one way to create: the sheet's Set alert opens the same screen the Technicals page and the list use
  const sheet = read("components/phone/SymbolSheet.tsx");
  assert.doesNotMatch(sheet, /sheet-more-alerts/);
  assert.match(sheet, /testId="sheet-alert"[^\n]*setAlerting\(true\)/);
});
