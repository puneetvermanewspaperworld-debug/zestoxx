import {
  LayoutDashboard,
  LineChart,
  Zap,
  Store,
  SlidersHorizontal,
  Landmark,
  Newspaper,
  Bell,
  BellRing,
  ListOrdered,
  Wallet,
  Activity,
  Flame,
  Star,
  Calculator,
  Percent,
  CalendarDays,
  BookOpen,
  CandlestickChart,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** href relative to /app; trade points at a default symbol */
  href: string;
}

export const NAV: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/app/dashboard" },
  { id: "watchlist", label: "Watchlist", icon: Star, href: "/app/watchlist" },
  { id: "trade", label: "Trade", icon: LineChart, href: "/app/trade/RELIANCE" },
  { id: "pulse", label: "Pulse", icon: Zap, href: "/app/pulse" },
  { id: "markets", label: "Markets", icon: Store, href: "/app/markets" },
  { id: "movers", label: "Movers", icon: Flame, href: "/app/movers" },
  { id: "fno", label: "F&O Analyzer", icon: Calculator, href: "/app/fno" },
  { id: "technicals", label: "Technicals", icon: CandlestickChart, href: "/app/technicals" },
  { id: "options", label: "Options", icon: SlidersHorizontal, href: "/app/options" },
  { id: "buildup", label: "Buildup", icon: Activity, href: "/app/buildup" },
  { id: "fiidii", label: "FII/DII", icon: Landmark, href: "/app/fiidii" },
  { id: "mtf", label: "MTF", icon: Percent, href: "/app/mtf" },
  { id: "calendar", label: "Expiry calendar", icon: CalendarDays, href: "/app/calendar" },
  { id: "journal", label: "Journal", icon: BookOpen, href: "/app/journal" },
  { id: "news", label: "News", icon: Newspaper, href: "/app/news" },
  { id: "alerts", label: "Alerts", icon: Bell, href: "/app/alerts" },
  { id: "my-alerts", label: "My alerts", icon: BellRing, href: "/app/my-alerts" },
  { id: "orders", label: "Orders", icon: ListOrdered, href: "/app/orders" },
  { id: "portfolio", label: "Portfolio", icon: Wallet, href: "/app/portfolio" },
];
