import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = { title: "Privacy · Zestoxx", description: "What Zestoxx stores and for how long. Draft for legal review, not final." };

/** Plain-words privacy page, written from what the code stores today (lib/guest.ts, prisma/schema.prisma). A draft: for a lawyer to review. */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated="9 December 2026" current="/privacy">
      <p>This page says what Zestoxx stores about you, in plain words. It describes what the app does today.</p>

      <h2>What we do not ask for</h2>
      <p>
        There is no sign-up and no KYC. Zestoxx does not ask for your name, email address, phone number, bank details or any identity document. Paper
        money only: nothing here connects to a bank, broker or exchange account.
      </p>

      <h2>Your guest account</h2>
      <ul>
        <li>
          The first time you open the app, the server makes a guest account and puts a random token in a cookie called <code>zx_guest</code>. The cookie is
          kept for a year and cannot be read by the page&rsquo;s scripts.
        </li>
        <li>
          The database stores only a hash of that token (not the token), a placeholder address that is not an email of yours, the name &ldquo;Guest&rdquo;,
          your virtual balance, when the account was made, and the last day you were seen.
        </li>
      </ul>

      <h2>What you create in the app</h2>
      <p>
        Your watchlists, holdings, orders (including GTT and stop-loss orders), price alerts, SIP plans, notes on symbols, and trade-journal notes and
        tags are stored against your guest account, so they are there next time you open the app on the same device.
      </p>

      <h2>Network address</h2>
      <p>
        To limit how many guest accounts one network address can make in a day, the server keeps a keyed hash of the address (not the address itself)
        with the time. These records are deleted after 7 days.
      </p>

      <h2>On your device</h2>
      <p>
        The browser also keeps settings on your device: theme and colours, chart choices and drawings, whether your balance is hidden, and whether you
        dismissed a notice. These are kept in your browser, on your device.
      </p>

      <h2>How long it is kept</h2>
      <ul>
        <li>A guest account that has not been seen for 90 days is deleted by a daily job, together with what is stored against it.</li>
        <li>&ldquo;Reset my paper account&rdquo; on the Account page clears your balance, holdings, orders, alerts, SIPs and watchlists.</li>
        <li>There is no button yet to delete the account itself. Clearing your cookies means you can no longer reach it, and it is removed after 90 days.</li>
      </ul>

      <h2>Who else handles data</h2>
      <ul>
        <li>The app is hosted on Vercel, which keeps ordinary server logs of requests.</li>
        <li>The database is run by [database provider to be named before publishing].</li>
        <li>Prices are fetched by our server from the sources on the Data sources page. Your browser does not talk to them for prices.</li>
        <li>The app does not include advertising or analytics code of its own.</li>
      </ul>

      <h2>Contact</h2>
      <p>[Contact details for questions about your data to be added before publishing.]</p>
    </LegalPage>
  );
}
