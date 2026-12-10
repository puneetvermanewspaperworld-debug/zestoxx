import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";
import { ATTRIBUTION_NOTICE, TRADINGVIEW_URL } from "@/lib/chart/notice";

export const metadata: Metadata = { title: "Data sources and attribution · Zestoxx", description: "Where Zestoxx's prices and data come from. Draft for legal review, not final." };

/** Where each kind of data comes from. A draft: the terms of each source are for a lawyer to check, and the open items are marked in the text. */
export default function DataSourcesPage() {
  return (
    <LegalPage title="Data sources and attribution" updated="9 December 2026" current="/data-sources">
      <p>This is where the data in Zestoxx comes from. Prices may be delayed, and a source may be unavailable at times.</p>

      <h2>Upstox</h2>
      <p>
        Prices for NSE shares and indices, candles for charts, option chains and option contracts, and the list of tradable instruments come from Upstox
        through its API. Showing this data to the public is subject to Upstox&rsquo;s terms and display rights. [Status of the display rights to be
        confirmed before publishing.]
      </p>

      <h2>NSE</h2>
      <p>
        The trading-holiday calendar, FII/DII figures, participant-wise open interest and index valuation figures come from files and pages published by
        the National Stock Exchange of India. [NSE&rsquo;s terms for this use to be confirmed before publishing.]
      </p>

      <h2>CoinGecko</h2>
      <p>
        Prices and history for Bitcoin, Ethereum and Solana come from CoinGecko (
        <a className="text-primary-600 underline" href="https://www.coingecko.com" rel="noopener noreferrer">
          coingecko.com
        </a>
        ). [CoinGecko&rsquo;s terms and attribution wording to be confirmed before publishing.]
      </p>

      <h2>TradingView Lightweight Charts</h2>
      <p>
        The charts are drawn with TradingView Lightweight Charts, an open-source library. Plain-text attribution, as its notice asks:
      </p>
      <p data-testid="tv-notice">{ATTRIBUTION_NOTICE}</p>
      <p>
        <a className="text-primary-600 underline" href={TRADINGVIEW_URL} rel="noopener noreferrer">
          Charts by TradingView Lightweight Charts
        </a>
      </p>

      <h2>Calculated by Zestoxx</h2>
      <p>
        Pulse scores, Buildup tags, max pain, put-call ratio, Greeks and similar figures are calculated by Zestoxx from the data above. The sources do not
        provide or endorse them. Option chains that could not be fetched are shown as examples, labelled &ldquo;Simulated&rdquo;.
      </p>

      <h2>Fonts</h2>
      <p>The fonts, Inter and Space Grotesk, are used under the SIL Open Font License. The licences are kept with the font files.</p>
    </LegalPage>
  );
}
