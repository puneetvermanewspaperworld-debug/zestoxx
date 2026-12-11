import { redirect } from "next/navigation";

/** Alerts used to have a page of their own for the price alerts saved with the account. They are in the one list now, with the alerts of this device. */
export default function AlertsPage() {
  redirect("/app/my-alerts");
}
