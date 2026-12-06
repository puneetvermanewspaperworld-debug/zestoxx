import { BUILDUP_META, type Buildup } from "@/lib/options";

/** Text colour that stays readable on each class's solid badge. */
export const BADGE_TEXT: Record<Buildup, string> = {
  "long-buildup": "text-white",
  "short-covering": "text-ink",
  "short-buildup": "text-white",
  "long-unwinding": "text-ink",
};

/** Badge fills: darker than the heatmap swatches where the label is white, so it reads at 4.5:1 or better. */
export const BADGE_BG: Record<Buildup, string> = {
  "long-buildup": "bg-up-700",
  "short-covering": "bg-teal-300",
  "short-buildup": "bg-down-700",
  "long-unwinding": "bg-orange-300",
};

/** The red-green-blue triple of a class's tint ("16 185 129"): the two main classes follow the theme (and the colour-blind look), the others are fixed. */
export const tintRgb = (k: Buildup): string => (k === "long-buildup" ? "var(--cell-up)" : k === "short-buildup" ? "var(--cell-down)" : BUILDUP_META[k].rgb.join(" "));
