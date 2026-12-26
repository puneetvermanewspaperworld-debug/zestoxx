import { MIN_GAP_MS } from "./quote-poll";

/** what the poll needs of the page: whether it is shown, and to hear when that changes (the browser's `document`, or a stand-in in a test) */
export interface PollPage {
  visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Ask again every `everyMs`, but only while the tab is shown. Nothing is asked while it is hidden (a phone with the app in the background, another tab in front), and the moment
 * it is shown again `ask` is called at once (not within 2 s of the last time), not at the next tick. The caller makes the first ask itself. Returns the function that stops it.
 *
 * For what only a screen shows: a contract's quote, a chain, depth, movers, candles, the F&O snapshot, the Buildup bars, the marks of held options. NOT for anything that can
 * fill or cancel an order or fire an alert or a SIP: the share, index and crypto prices those use (ZestoxxProvider's quote loops) and their own checks have their own timers.
 */
export function pollWhileVisible(ask: () => void, everyMs: number, page: PollPage | undefined = typeof document === "undefined" ? undefined : document): () => void {
  let last = Date.now();
  const shown = () => !page || page.visibilityState !== "hidden";
  const now = () => {
    last = Date.now();
    ask();
  };
  const timer = setInterval(() => {
    if (shown()) now();
  }, everyMs);
  const wake = () => {
    if (shown() && Date.now() - last >= MIN_GAP_MS) now();
  };
  page?.addEventListener("visibilitychange", wake);
  return () => {
    clearInterval(timer);
    page?.removeEventListener("visibilitychange", wake);
  };
}
