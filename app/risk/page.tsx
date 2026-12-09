import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = { title: "Risk disclosure · Zestoxx", description: "Paper trading is not real trading, and Zestoxx is not a broker or adviser. Draft for legal review, not final." };

/** Plain-words risk page. It makes no claim of registration with any regulator and gives no investment advice. A draft: for a lawyer to review. */
export default function RiskPage() {
  return (
    <LegalPage title="Risk disclosure, and not a broker or adviser" updated="9 December 2026" current="/risk">
      <h2>Paper trading is not real trading</h2>
      <ul>
        <li>Zestoxx uses virtual money. Results here do not show what would have happened with real money.</li>
        <li>
          Real trading has costs and effects that a practice account does not feel: charges and taxes, orders that are only partly filled or filled at a
          worse price, markets that move fast, and your own reactions when real money is at stake.
        </li>
        <li>
          Trading shares, futures and options can lose money. Some positions, such as selling options or trading futures, can lose more than the amount
          first put in.
        </li>
      </ul>

      <h2>Prices can be late, wrong or missing</h2>
      <p>
        Prices come from outside sources and may be delayed. A price on screen may not be the price at which a real trade could happen. Where there is
        no price the app shows &ldquo;--&rdquo;. Option chains labelled &ldquo;Simulated&rdquo; are examples and are not exchange data.
      </p>

      <h2>Stop-losses, GTT orders and alerts</h2>
      <p>
        These are checked only while Zestoxx is open. If the app was closed, the next visit looks at the candles since the order was placed and fills it
        at the first candle that crossed the trigger, and says that the fill is simulated.
      </p>

      <h2>Scores and tags are not recommendations</h2>
      <p>
        Pulse scores, Buildup tags, max pain and similar figures are calculated by Zestoxx from price data for learning. They are not predictions and not
        a recommendation to buy, sell or hold anything.
      </p>

      <h2>Not a broker or adviser</h2>
      <ul>
        <li>Zestoxx does not place orders with any exchange or broker, and it does not hold or move anyone&rsquo;s money.</li>
        <li>Zestoxx does not give investment advice, tips or recommendations.</li>
        <li>Zestoxx does not claim to be registered as a broker, investment adviser, research analyst or any other regulated kind of firm.</li>
        <li>If you want advice about real money, speak to a person who is allowed to give it.</li>
      </ul>
    </LegalPage>
  );
}
