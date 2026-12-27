# NSE holidays 2027: where the list comes from

Source: NSE circular **NSE/FAOP/78112** (22 Dec 2026), "Trading holidays for the calendar year 2027", Futures & Options.
It was cross-checked against the equity-segment circular **NSE/CMTR/78111** of the same date (identical list).
`https://nsearchives.nseindia.in/content/circulars/FAOP78112.pdf`

NSE's holiday-master API had no 2027 entries when this was added (26 Dec 2026), so `npm run check:holidays` now says
"NSE's list has no 2027 yet, so it was NOT compared" instead of calling every 2027 date wrong. Compare 2027 by hand against
the circular until the API lists it.

| Date | Day | Holiday |
|---|---|---|
| 26 Jan | Tue | Republic Day |
| 6 Mar | Sat | Mahashivratri |
| 10 Mar | Wed | Id-Ul-Fitr (Ramadan Eid) |
| 22 Mar | Mon | Holi |
| 26 Mar | Fri | Good Friday |
| 14 Apr | Wed | Dr. Baba Saheb Ambedkar Jayanti |
| 15 Apr | Thu | Shri Ram Navami |
| 19 Apr | Mon | Shri Mahavir Jayanti |
| 1 May | Sat | Maharashtra Day |
| 17 May | Mon | Bakri Id |
| 16 Jun | Wed | Muharram |
| 15 Aug | Sun | Independence Day |
| 4 Sep | Sat | Ganesh Chaturthi |
| 2 Oct | Sat | Mahatma Gandhi Jayanti |
| 9 Oct | Sat | Dussehra |
| 29 Oct | Fri | Diwali Laxmi Pujan |
| 30 Oct | Sat | Diwali-Balipratipada |
| 14 Nov | Sun | Prakash Gurpurb Sri Guru Nanak Dev |
| 25 Dec | Sat | Christmas |

19 dates; ten fall on weekdays.

## Muhurat trading 2027: timings are NOT known

The circular says Muhurat trading will be held on Fri 29 Oct 2027 and that its timings "shall be notified subsequently".
The app therefore shows 29 Oct 2027 as a plain holiday with a line saying the timings have not been announced
(`MUHURAT_PENDING` in `lib/market-calendar.ts`). No hours are invented.

When NSE announces the timings: add the day to `SPECIAL_SESSIONS` in `lib/market-calendar.ts` (as 2026-11-08 is) and delete the
`MUHURAT_PENDING` entry; a unit test fails if a day is in both.
