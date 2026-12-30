"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import { useScreenMode } from "@/lib/useScreenMode";
import { useAction } from "./useAction";

/**
 * The seven screens are not in the code every page loads: each is fetched when it is first needed, and all of them are fetched in the background a few seconds after
 * the page is up (preloadActionScreens, called by PhoneWarmup), so that the first tap on Buy does not wait for them. Together they were about 80 KB of the 745 KB every page started with.
 */
const load = {
  order: () => import("./OrderScreen"),
  gtt: () => import("./GttScreen"),
  alert: () => import("./AlertScreen"),
  note: () => import("./NoteScreen"),
  option: () => import("./OptionScreen"),
  sip: () => import("./SipScreen"),
  ochart: () => import("./ContractChartScreen"),
};
/** Fetch every screen now, one at a time, each when the browser has nothing else to do. */
export function preloadActionScreens(): void {
  Object.values(load).forEach((fetchScreen) => whenIdle(() => void fetchScreen()));
}
/** For a sheet that leads on to an order screen or a chart: when it opens, fetch what its buttons will need, so that a tap on one does not wait for code (on a page PhoneWarmup does not warm, this is the only warning there is). */
export function usePreloadActionScreens(chart = false): void {
  useEffect(() => {
    preloadActionScreens();
    if (chart) whenIdle(() => void import("@/components/chart/ChartWithTools"));
  }, [chart]);
}
export const whenIdle = (cb: () => void): void => (typeof requestIdleCallback === "function" ? void requestIdleCallback(cb, { timeout: 4000 }) : void setTimeout(cb, 1500));

const OrderScreen = dynamic(load.order, { ssr: false });
const GttScreen = dynamic(load.gtt, { ssr: false });
const AlertScreen = dynamic(load.alert, { ssr: false });
const NoteScreen = dynamic(load.note, { ssr: false });
const OptionScreen = dynamic(load.option, { ssr: false });
const SipScreen = dynamic(load.sip, { ssr: false });
const ContractChartScreen = dynamic(load.ochart, { ssr: false });

/**
 * Draws the action screen named by the address, over whatever page is open, on a phone. (A wide screen keeps the forms it has always had.)
 * Each kind of screen is added here as it is built.
 */
export default function ActionHost() {
  const mode = useScreenMode();
  const { current, closeAction, leaveTo } = useAction();
  if (mode === "wide" || !current) return null;
  switch (current.kind) {
    case "order":
      return <OrderScreen key={`order-${current.symbol}-${current.side}-${current.qty ?? ""}-${current.mode ?? ""}-${current.pos ? "p" : ""}`} symbol={current.symbol} side={current.side} qty={current.qty} startMode={current.mode} pos={current.pos} onClose={closeAction} onLeave={leaveTo} />;
    case "gtt":
      return <GttScreen key={`gtt-${current.symbol}-${current.editId ?? ""}`} symbol={current.symbol} editId={current.editId} onClose={closeAction} onLeave={leaveTo} />;
    case "alert":
      return <AlertScreen key={`alert-${current.symbol}-${current.editId ?? ""}`} symbol={current.symbol} editId={current.editId} onClose={closeAction} onLeave={leaveTo} />;
    case "note":
      return <NoteScreen key={`note-${current.symbol}`} symbol={current.symbol} onClose={closeAction} />;
    case "option":
      return <OptionScreen key={`option-${current.underlying}-${current.expiry}-${current.strike}-${current.type}-${current.side}-${current.mode ?? ""}-${current.pos ? "p" : ""}`} underlying={current.underlying} expiry={current.expiry} strike={current.strike} type={current.type} side={current.side} startMode={current.mode} pos={current.pos} onClose={closeAction} onLeave={leaveTo} />;
    case "ochart":
      return <ContractChartScreen key={`ochart-${current.underlying}-${current.expiry}-${current.strike}-${current.type}`} underlying={current.underlying} expiry={current.expiry} strike={current.strike} type={current.type} onClose={closeAction} />;
    case "sip":
      return <SipScreen key="sip" onClose={closeAction} onLeave={leaveTo} />;
    default:
      return null;
  }
}
