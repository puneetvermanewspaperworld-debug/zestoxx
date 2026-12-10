import TechnicalsHome from "@/components/views/TechnicalsHome";

export const metadata = { title: "Technicals" };

/** Technicals before a symbol is chosen: a search box, and the symbols to start from. The symbol's own page is /app/technicals/[symbol]. */
export default function TechnicalsHomePage() {
  return <TechnicalsHome />;
}
