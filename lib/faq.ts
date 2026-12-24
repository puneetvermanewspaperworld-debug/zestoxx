import { BUILDUP_META, BUILDUP_ORDER } from "./options";
import { PATTERNS, PATTERN_THRESHOLDS } from "./chart/patterns";
import { PIVOT_DISCLAIMER, PIVOT_TYPES } from "./chart/pivot-points";
import { LEVELS_NOTE } from "./oi-levels";

/**
 * The FAQ (Account → Help → FAQ). Every answer is made of text the app already carried or of the explanations the owner gave: the long
 * "how to read this" notes that used to sit under a chart or a table are here, and the screen keeps one short line with a "Learn more" link to the
 * answer. Nothing new is claimed: no legal statement, no figure that is not already on a screen. Pure data, so a test can check every link lands on an answer.
 */

export type FaqBlock = { kind: "p"; text: string } | { kind: "list"; items: string[] };

export interface FaqItem {
  id: string;
  question: string;
  answer: FaqBlock[];
}
export interface FaqSection {
  id: string;
  title: string;
  items: FaqItem[];
}

const p = (text: string): FaqBlock => ({ kind: "p", text });
const list = (items: string[]): FaqBlock => ({ kind: "list", items });

export const FAQ_SECTIONS: readonly FaqSection[] = [
  {
    id: "options",
    title: "Buildups and the option chain",
    items: [
      {
        id: "buildup-read",
        question: "How do I read Buildups?",
        answer: [
          p("A buildup compares two things for each option contract against the previous session: the direction of its premium and the direction of its open interest (OI, the contracts still open). Together they say whether money is entering or leaving a position."),
          list(BUILDUP_ORDER.map((k) => `${BUILDUP_META[k].label} (${BUILDUP_META[k].code}): ${BUILDUP_META[k].meaning}`)),
          list([
            "Each call and put is classified separately, on its own premium and OI. A put's “long buildup” means put buyers are adding: that is bearish for the index, not bullish.",
            "Only contracts that traded today and have a prior-session reference are counted, so thinly traded far strikes don't distort the picture.",
            "By contracts counts each contract equally; By OI change weights each by how many contracts of OI it added or shed, so heavy positioning matters more.",
            "Time window lets you measure the same thing over the last 1, 5, 10, 30, 60 or 100 minutes, or between any two times you choose, instead of since the previous close. It uses per-minute data for the strikes within 12 of the money, so a short window shows what changed just now.",
          ]),
          p("This is a read on positioning, not a prediction or advice."),
        ],
      },
      {
        id: "oi-change-chart",
        question: "How do I read the OI change chart?",
        answer: [
          p("Left bar of a strike is its call, right bar its put. A bar goes up where open interest was added and down where it was shed over the window."),
          p("C and P label the strikes with the highest call and put open interest at the moment the figures are as of, read the way the Options page's Levels read them (a C or P is left off when its strike is not among those drawn)."),
          p(LEVELS_NOTE),
          p("The spot line is the spot now. A contract that has hardly traded, or whose price or open interest did not move, has no state."),
          p("Educational data, not a recommendation."),
        ],
      },
      {
        id: "oi-levels",
        question: "What are Highest call OI and Highest put OI?",
        answer: [
          p(LEVELS_NOTE),
          p("The highest call OI is the strike with the most call open interest at or above the spot, and the highest put OI the strike with the most put open interest at or below it, within the usual range."),
          p("The range is read within a share of the spot either way: two standard deviations to expiry, from the ATM IV. When the ATM IV is not available, the range is fixed at 3%, and the screen says so."),
          p("A level shows “--” when there is no open interest within the usual range."),
        ],
      },
      {
        id: "chain-summary",
        question: "What do the option chain Summary and Levels show?",
        answer: [
          p("Summary: who holds the open interest, and India VIX. PCR, Max Pain and ATM IV are in the bar at the bottom of the chain."),
          p("The implied move and the IV rank sit on one line. Tap the info button beside them to see what each is worked out from."),
          p("Levels: the strikes with the highest put and call open interest (see “What are Highest call OI and Highest put OI?”)."),
          p("Summary and Levels are closed on every visit, one line each, and open with a tap."),
        ],
      },
    ],
  },
  {
    id: "technicals",
    title: "Technicals and the chart",
    items: [
      {
        id: "averages",
        question: "What do the 5-bar, 20-bar, 50-bar and 200-bar averages mean?",
        answer: [
          p("A 5-bar average is the average closing price of the last 5 candles, a 20-bar average of the last 20, a 50-bar of the last 50, and a 200-bar of the last 200."),
          p("A bar is one candle of the chart you are looking at, so on a daily chart 5 bars is about one trading week, 20 bars about one month, 50 bars about two and a half months and 200 bars about ten months; on a 5-minute chart they are 25 minutes, 100 minutes and so on."),
          p("Short averages follow price closely; long ones move slowly and show the bigger trend."),
          p("Price above an average, or a short average crossing a long one, is something people watch, but it is history, not a forecast or a recommendation."),
        ],
      },
      {
        id: "range-20",
        question: "What is the 20-bar range?",
        answer: [
          p("The 20-bar range is the highest price and the lowest price of the last 20 bars, drawn as two dashed lines. A bar is one candle of the chart you are looking at."),
          p("Breakout watch uses the highest high and lowest low of the last 20 closed bars. A breakout is counted when a bar closes beyond them."),
          p("Educational data, not a recommendation."),
        ],
      },
      {
        id: "pivots",
        question: "What are pivot levels?",
        answer: [
          p("Pivots are worked out from one day's high, low and close. R1 to R3 are the levels above the pivot, S1 to S3 below it."),
          list(PIVOT_TYPES.map((t) => t.formula)),
          p(`${PIVOT_DISCLAIMER}.`),
        ],
      },
      {
        id: "candle-patterns",
        question: "How are the candlestick patterns decided?",
        answer: [
          p(
            `Fixed rules on the shape of a candle (a body of at most ${PATTERN_THRESHOLDS.dojiBody * 100}% of its range for a doji; shadows ${PATTERN_THRESHOLDS.longShadow}x and ${PATTERN_THRESHOLDS.shortShadow}x the body for a hammer or shooting star). No trend filter and no prediction: they describe what a candle looks like. They are not buy or sell signals.`,
          ),
          list(PATTERNS.map((x) => `${x.label}: ${x.rule}`)),
        ],
      },
      {
        id: "studies-volume",
        question: "Which studies need volume?",
        answer: [p("Volume studies and VWAP need real volume (indices and crypto have none here); VWAP is for intraday charts only.")],
      },
    ],
  },
];

/** Every answer's id, in the order of the page. */
export const FAQ_IDS: readonly string[] = FAQ_SECTIONS.flatMap((s) => s.items.map((i) => i.id));

/** Where "Learn more" goes: the FAQ page, scrolled to the answer. */
export const faqHref = (id: string): string => `/app/faq#${id}`;
