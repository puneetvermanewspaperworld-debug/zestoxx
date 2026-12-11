import MyAlertsView from "@/components/views/MyAlertsView";

export const metadata = { title: "My alerts" };

/** Every alert in one list: the price alerts saved with the account and the alerts of this device, watching, paused and fired. (/app/alerts and Orders → Alerts lead here.) */
export default function MyAlertsPage() {
  return <MyAlertsView />;
}
