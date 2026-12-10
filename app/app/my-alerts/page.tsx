import MyAlertsView from "@/components/views/MyAlertsView";

export const metadata = { title: "My alerts" };

/** The alerts of this device: watching, paused and fired. The ones set with Set alert on a symbol (price alerts saved with the account) are /app/alerts. */
export default function MyAlertsPage() {
  return <MyAlertsView />;
}
