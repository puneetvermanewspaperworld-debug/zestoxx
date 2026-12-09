import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = { title: "Terms · Zestoxx", description: "How Zestoxx works and what to expect from it. Draft for legal review, not final." };

/** Plain-words terms, written from what the app does today. A draft: the wording is for a lawyer to review. */
export default function TermsPage() {
  return (
    <LegalPage title="Terms" updated="9 December 2026" current="/terms">
      <p>These are the terms for using Zestoxx, in plain words. They describe what the app does today.</p>

      <h2>What Zestoxx is</h2>
      <p>
        Zestoxx is a paper-trading and learning tool for Indian markets and a few crypto assets. You trade with virtual money. No real order is ever
        sent to an exchange or a broker, and no real money moves.
      </p>

      <h2>Your paper account</h2>
      <ul>
        <li>You do not need to sign up. The first time you open the app it gives you a guest paper account, kept by a cookie on your device.</li>
        <li>The account starts with ₹10,00,000 of virtual money. You can reset it from the Account page.</li>
        <li>If you clear your cookies or use another device, you start a new account. There is no way to get the old one back.</li>
        <li>A guest account that is not opened for 90 days is deleted, with everything in it.</li>
        <li>Virtual money has no value. It cannot be withdrawn, sold or exchanged.</li>
      </ul>

      <h2>Prices and data</h2>
      <ul>
        <li>Prices and charts come from outside sources (see Data sources and attribution). They may be delayed, wrong or missing.</li>
        <li>Where a price is not available the app shows &ldquo;--&rdquo;. A paper order needs a price, so it cannot be placed without one.</li>
        <li>Option chains that could not be fetched are shown as examples and are labelled &ldquo;Simulated&rdquo;.</li>
        <li>Alerts, stop-losses and GTT orders are checked only while Zestoxx is open. They are not guaranteed to fire at any given time.</li>
      </ul>

      <h2>Not advice</h2>
      <p>
        Nothing on Zestoxx is investment advice or a recommendation to buy or sell anything. Scores and tags (such as Pulse and Buildup) are
        calculated from price data for learning. Read the Risk disclosure page too.
      </p>

      <h2>Using it fairly</h2>
      <ul>
        <li>Do not try to break the app, overload it, or collect its data in bulk.</li>
        <li>The app limits how many guest accounts one network address can create in a day.</li>
      </ul>

      <h2>Changes and availability</h2>
      <p>
        Zestoxx can change, be unavailable, or stop at any time, and what is stored may be deleted. It is provided as it is. These terms may change;
        the date at the top shows when they last did.
      </p>

      <h2>Contact</h2>
      <p>[Contact details to be added before publishing.]</p>
    </LegalPage>
  );
}
