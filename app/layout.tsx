import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { PRE_PAINT_SCRIPT } from "@/lib/theme/prefs";
import { PAGE } from "@/lib/theme/tokens";

// Self-hosted (latin subset, variable weight), so a build never has to reach Google Fonts — a clean
// Vercel build with no cache failed on the Google loader. Both fonts are under the SIL Open Font
// License; the licences sit beside the files in app/fonts/. Only the latin subset, as before.
const inter = localFont({
  src: "./fonts/Inter-latin-wght.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
});

const spaceGrotesk = localFont({
  src: "./fonts/SpaceGrotesk-latin-wght.woff2",
  variable: "--font-space-grotesk",
  weight: "300 700",
  display: "swap",
});

// themeColor: the colour of the browser's bar and of an installed app's status bar; the light page's, as the manifest says
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: PAGE.light };

export const metadata: Metadata = {
  title: "Zestoxx — Trade with an edge",
  description:
    "Charts, options chains, institutional flow data and a composite signal — all in one place, risk-free with paper trading.",
  // an installed copy on an iPhone opens full screen, named Zestoxx (the manifest does the same elsewhere; the icon is app/apple-icon.png)
  appleWebApp: { capable: true, title: "Zestoxx", statusBarStyle: "black" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning: the script below sets data-theme, data-cb and the accent's properties on <html> before React starts
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* the person's theme, applied before the first paint so the page never flashes the wrong one (lib/theme/prefs.ts) */}
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_SCRIPT }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
