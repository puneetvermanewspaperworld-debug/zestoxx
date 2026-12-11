import { levelOfPriceAlert, sideOfPriceAlert } from "@/lib/price-alert";
import type { PriceAlert } from "@/lib/types";
import { ACCOUNT_LABEL, DEVICE_LABEL, describe, firedLine } from "./text";
import { isCandleKind, type Alert, type AlertKind, type AlertStatus, type Fired } from "./types";

/**
 * The one list of alerts: the price alerts saved with the account (the older "Set alert" ones) and the alerts of this device (a move, a level, an
 * average cross, RSI, a breakout), as rows. Pure: both kinds in, rows out, so what is listed, how each is labelled and which actions it has can be tested
 * without a page. Nothing here reads storage or the network, and nothing is changed: the stored alerts of either kind are left exactly as they are.
 *
 *  - An account alert is only ever watching (the account has no pause, and a fired one leaves it, as it always did). It can be edited and deleted.
 *  - A device alert can be paused, resumed, re-armed after it fired, and deleted.
 *  - A fired account alert is a record kept on this device (store.recordAccountFire): it can be set again (a new account alert) and deleted.
 */
export type Source = "account" | "device";

export interface ListRow {
  /** unique in the list, and the same from one render to the next */
  key: string;
  source: Source;
  symbol: string;
  status: AlertStatus;
  kind: AlertKind;
  /** what it waits for, in a phrase that follows "Alert me when" */
  phrase: string;
  /** the time frame of a candle alert */
  frame?: string;
  fired?: Fired;
  firedLine: string | null;
  /** the id in this device's store (a device alert, or the record of a fired account alert) */
  deviceId?: string;
  /** the id in the account (an account alert that is still watching) */
  accountId?: number;
  /** true for the record of an account alert that fired */
  record: boolean;
  /** an account alert that is watching: the side and the level, for editing it and for setting a fired one again */
  price?: { side: "above" | "below"; level: number };
  actions: { pause: boolean; resume: boolean; rearm: boolean; edit: boolean; delete: boolean };
}

export const SOURCE_LABEL: Record<Source, string> = { account: ACCOUNT_LABEL, device: DEVICE_LABEL };

function deviceRow(a: Alert): ListRow {
  const record = a.via === "account";
  const price = a.spec.kind === "level" ? { side: a.spec.side, level: a.spec.level } : undefined;
  return {
    key: record ? a.id : `dev-${a.id}`,
    source: record ? "account" : "device",
    symbol: a.symbol,
    status: a.status,
    kind: a.spec.kind,
    phrase: describe(a.symbol, a.spec),
    frame: isCandleKind(a.spec.kind) ? (a.spec as { frame: string }).frame : undefined,
    fired: a.fired,
    firedLine: firedLine(a),
    deviceId: a.id,
    record,
    price: record ? price : undefined,
    actions: {
      pause: !record && a.status === "active",
      resume: !record && a.status === "paused",
      rearm: a.status === "triggered",
      edit: false,
      delete: true,
    },
  };
}

function accountRow(a: PriceAlert): ListRow {
  const price = { side: sideOfPriceAlert(a), level: levelOfPriceAlert(a) };
  const spec = { kind: "level", ...price } as const;
  return {
    key: `acct-live-${a.id}`,
    source: "account",
    symbol: a.symbol,
    status: "active",
    kind: "level",
    phrase: describe(a.symbol, spec),
    firedLine: null,
    accountId: a.id,
    record: false,
    price,
    actions: { pause: false, resume: false, rearm: false, edit: true, delete: true },
  };
}

/** Both kinds as one list: those watching or paused (the account's first), and those that fired, the latest first. */
export function buildList(device: readonly Alert[], account: readonly PriceAlert[]): { waiting: ListRow[]; fired: ListRow[] } {
  const waiting = [...account.map(accountRow), ...device.filter((a) => a.status !== "triggered").map(deviceRow)];
  const fired = device
    .filter((a) => a.status === "triggered")
    .map(deviceRow)
    .sort((x, y) => (y.fired?.at ?? 0) - (x.fired?.at ?? 0));
  return { waiting, fired };
}
