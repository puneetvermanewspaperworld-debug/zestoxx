import type { MetadataRoute } from "next";
import { PAGE } from "@/lib/theme/tokens";

/**
 * Makes Zestoxx installable: "Add to Home screen" on a phone opens it as an app of its own, on the Watchlist. The colours are the light page's, the
 * look a person who never chose gets (lib/theme/prefs.ts). Installing needs a manifest, icons and a secure page; it needs no service worker (Next's
 * own guidance, and Chrome's installability check passes without one), so there is none: nothing is cached for offline use, and every visit is live.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app/watchlist",
    name: "Zestoxx",
    short_name: "Zestoxx",
    description: "Charts, options chains and institutional flow data, with risk-free paper trading.",
    start_url: "/app/watchlist",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: PAGE.light,
    theme_color: PAGE.light,
    categories: ["finance"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
