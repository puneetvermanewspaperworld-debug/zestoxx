# Queue report, 30 Dec 2026 (unattended run)

Nothing here is merged. Every job ends at "branch pushed". Each entry: branch, tip, gate result, what to check on the preview, decisions, open questions.

## Job A: pivot-date-fix

- Branch: `pivot-date-fix`, tip `a69392c`, cut from main `99455ba`.
- Gate `ga1`: GREEN. Unit 2421/2421, tsc 0, eslint 0, build 0, e2e 1840 passed / 2 skipped / 0 failed, claim-off 1 passed, tracked files changed by the run: 0.
- Cause: while the market is open, the Technicals "Pivot levels" card took "the day before the newest candle". Today's daily candle only arrives after the close, so the newest candle was 29 Dec and "the day before" was 28 Dec. The price marker also used the last candle's close (29 Dec close), not spot. The Trade chart was already right because it uses today's date and the NSE calendar.
- Fix: the card now works from the newest whole day strictly before today by the NSE trading-day calendar (not weekday arithmetic). It says the source date, names the method ("Method: Classic"), shows a gap note if the candles lack the expected day, and hides the price marker when the newest candle is older than today.
- Check on the preview (Technicals page, NIFTY and BANKNIFTY, during market hours): label says "from 29 Dec", source figures match the published 29 Dec numbers (NIFTY pivot 25,281.87; BANKNIFTY 62,971.38), "Method: Classic" line is there, no stale price marker.
- Classic vs Fibonacci: the card is Classic. The Trade chart's pivot setting can be Fibonacci or Camarilla. The pivot P is the same; R and S differ. The card says so.
- PCR wording: the threshold (put OI divided by call OI, compared with 1) was right. The display contradicted itself: 0.996 showed as "1.00" next to "more calls than puts". Wording now follows the rounded figure (equal at 1.00). Decision: fix wording only, not the threshold.
- Decisions: hide the price marker when stale rather than guess; show a gap note rather than silently use an older day.
- Open questions: none.
- Details: `docs/pivot-date-fix/findings.md` on the branch.

## Job B: nextjs-security-upgrade

- Branch: `nextjs-security-upgrade`, tip `6ecfb8c` (upgrade commit `f7c513e` plus two doc commits), cut from main `99455ba`.
- Gate `gb1`: GREEN. Unit 2412/2412, tsc 0, eslint 0 errors, build 0, e2e 1838 passed / 2 skipped / 0 failed, claim-off 1 passed, tracked files changed by the run: 0.
- What changed: `next` and `eslint-config-next` 16.3.3 to 16.5.3 (exact pins). Transitive: sharp 0.35.6, @next/safe-image-optimization 0.0.5 (new), fastq, @swc/helpers, semver. Everything in the lockfile diff is at least 13 days old (checked on the registry). No source file changed.
- Exposure: the old version was inside the range of every 2026 Next advisory, but Zestoxx uses none of the vulnerable features (no ImageResponse/next/og, no next/image, no middleware/proxy, no Server Actions, no `use cache`, no Edge runtime). Real exposure was low. Full table in `docs/nextjs-security-upgrade/report.md`.
- npm audit: 18 findings (2 critical) down to 16 (1 critical); `next` and `sharp` no longer listed. The rest are Prisma's CLI chain (needs Prisma 8, a major) and dev tooling; I did not run `npm audit fix`.
- `ignore-scripts`: feasible, tested in a throwaway worktree. Needs an explicit `npx prisma generate` after install (the build scripts already do this). Not switched on: your decision.
- Check on the preview: the app loads and trades normally (Vercel builds it itself). No env or database change.
- Decisions: stayed on 16.5.3, not a newer canary; no `npm audit fix` (separate small branch if you want it).
- Open questions: should `ignore-scripts` be turned on? Do you want an `npm audit fix` branch?

## Job F: security-review

- Branch: `security-review`, tip `d97552d`, cut from main `99455ba`. Docs only (no gate, nothing fixed).
- File: `docs/security/review.md`.
- Result: no high-severity finding. Two Medium: (1) the app sets no security headers (no CSP, HSTS, frame protection, nosniff, referrer policy); (2) most Upstox-backed routes have no rate limit, so one visitor can use up the shared Upstox budget (`/api/margin` is the clearest). Lows: `new Function` in the chart formula box, one unescaped string in `dangerouslySetInnerHTML`, `clientIp` trusts `x-forwarded-for` (safe on Vercel), cron secret not compared in constant time, `X-Powered-By` header, public `/api/prices/stats`, paper balance sent by the browser (by design), npm audit items.
- Secrets: none in the built client bundle (the real token value was searched for, 0 matches), none in 321 commits of history by pattern (database-URL hits are placeholders in `.env.example`, README and tests). Pattern search only.
- Not tested: real Vercel preview headers, live cookie flags (no database locally), load behaviour. The doc ends with three `curl` commands for the preview.
- Check on the preview: run those commands.
- Open questions: do you want the headers fix as the next small job?

## Job C: futures-card

- Branch: `futures-card`, tip `7be9394`, cut from main `99455ba`.
- Gate `gc1` on tip `3f22b21`: unit 2428/2428, tsc 0, eslint 0, build 0, claim-off 1 passed, tracked files changed 0. E2E: 1876 passed, 2 skipped, **3 failed**: `buildup-compact.spec.ts:166` at 390 wide in light, dark and colour-blind ("the page is at least 350 px shorter"): the new card makes the page 22 px too tall for that old height budget (2957 against 2935). Not flaky; a real consequence of adding the card.
- Fix (`7be9394`, test only): the height allowance in that spec now includes 80 px for the futures card, with a comment. I re-ran that spec alone: 36/36 pass. **The full e2e gate was not re-run after this test-only change**, so the label is: gate green except for these three, fixed and re-checked on their own spec. If you want a full re-run, say so.
- Step 1 result (live Upstox, 30 Dec 14:42 IST): the feed gives everything for NIFTY and BANKNIFTY, all three expiries (25 Jan, 23 Feb, 30 Mar 2027): price, change vs previous close, OI, spot. "OI change vs previous close" is not in the quote: it is today's OI minus the OI in the last column of the previous trading day's daily candle (NIFTY Jan: 11,392,030 on 29 Dec, so +628,615). Details and the table: `docs/futures-card/findings.md`.
- What it is: a view-only card on the Buildup screen under the ATM IV / PCR / India VIX / Max pain tiles, for Nifty 50 and Bank Nifty only. One line collapsed (near-month price, premium or discount, buildup tag); opened: price, spot, premium, near-month OI, OI change, buildup state, rollover % with its formula, 3-month average ("Not enough history"), last-trade time, "Educational data, not a recommendation". "Unavailable" for anything missing or older than 10 minutes while the market is open. No order buttons.
- New `/api/futures` route with a 60/min per-address limit and a 4 s shared answer.
- 3-month average rollover: not built, needs a daily snapshot table and about 3 months of saved rows; what it would take is in the findings file (about 3 coding hours plus a gate).
- Check on the preview: Buildup screen with Nifty 50 selected: the card under the four tiles; tap it; switch to Bank Nifty (card follows) and to FINNIFTY or a stock (card gone). During market hours the figures should match your broker's NIFTY futures page.
- Decisions: stale after 10 minutes; card placed on Buildup (the four-tile screen), not on the Option chain page (six tiles).
- Screenshots: `docs/futures-card/after/` (360, 390, desktop; light, dark, colour-blind; closed and open).
- Open questions: none.

## Job G: shorting-and-futures-scoping (docs only, no gate)

- Branch: `shorting-futures-scoping`, tip `d8dc83d`, cut from main `99455ba`. File: `docs/scoping/shorting-and-futures.md`.
- Contents: what exists today (facts from the code), what option writing, index/stock futures and share short selling each need (Upstox data, rules with sources, code touchpoints, database changes as additive nullable columns, none applied), the shared engine (signed positions, margin ledger, daily mark-to-market, expiry settlement, forced closing), honest limits of paper margin, a phased plan (smallest useful first phase: index option writing, 18 to 22 coding hours, 3 gate runs), and 6 decisions for you.
- Rules were taken from web searches (broker explainers and NSE circular links); items I could not confirm in a primary circular are marked **[verify]** in the document (delivery short selling vs SLB, exact single-stock calendar-spread date 4 or 5 May 2026, Upstox's square-off time and penalty percentages, the daily MTM rule text, index option exercise style).
- Check on GitHub: just read the file.
- Open questions: the 6 decisions in section 7.
