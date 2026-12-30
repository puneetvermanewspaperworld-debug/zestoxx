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
