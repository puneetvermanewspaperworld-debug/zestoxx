# Zestoxx security review

Date: 30 Dec 2026. Code reviewed: main at `99455ba`. Read-only: nothing was changed or fixed. No secret value is written in this file (values were compared in memory and never printed).

**What was and was not tested.** Code reading covered all 28 route handlers, `lib/guest.ts`, `lib/cronAuth.ts`, `lib/rateLimit.ts`, `lib/portfolio.ts`, `next.config.ts`, `vercel.json`. Runtime checks (headers, bundle, probes) ran against a local `next start` of the same code built with Next 16.5.3 (the Job B branch; the app code is identical to main). Not tested: the real Vercel preview or production (so headers Vercel adds itself are unknown), the live cookie on a database-backed write (the local server had no database, by instruction), and any behaviour behind a real rate-limit load. Commands for you to check those are at the end.

## Summary, ranked

| # | Rank | Finding |
|---|---|---|
| 1 | Medium | The app sets no security headers (no CSP, HSTS, frame protection, nosniff, referrer or permissions policy) |
| 2 | Medium | Most Upstox-backed routes have no rate limit; one visitor can use up the shared Upstox budget |
| 3 | Low | "Sandboxed" chart formula uses `new Function` (runs with page access; self-only today, blocks a strict CSP) |
| 4 | Low | `dangerouslySetInnerHTML` in the F&O explainer builds HTML from strings, one of them (`name`) unescaped |
| 5 | Low | `clientIp` trusts `x-forwarded-for`; safe on Vercel, weak anywhere else |
| 6 | Low | Cron secret compared with `!==` (not constant time) |
| 7 | Low | `X-Powered-By: Next.js` header on pages |
| 8 | Low | `/api/prices/stats` is public and shows internal call counts |
| 9 | Low | Paper balance is whatever the browser sends (by design; matters if a leaderboard or real accounts come) |
| 10 | Low | npm audit: 16 findings (5 high in production dependencies, all in Prisma's CLI chain and `source-map-js`) |
| 11 | Info | Env variable name `UPSTOX_ANALYTICS_TOKEN` appears in two UI messages in the client bundle |
| 12 | Info | Things that are done well |

No high-severity issue was found.

## 1. Missing security headers (Medium)

Evidence: `next.config.ts` has no `headers()`; there is no `middleware`/`proxy` file. Local responses for `/`, `/app/watchlist` and `/api/*` carried only `X-Powered-By: Next.js` and cache headers: no `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy` or `Permissions-Policy`. Vercel adds some headers on its own domains (HSTS is usual); check the preview (commands below).

Why it matters: without frame protection the app can be framed on another site (clickjacking on the Buy/Sell buttons); without CSP an injection bug has no second line of defence.

Proposed fix (small, in this order):
1. Static `headers()` in `next.config.ts` for all routes: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` with camera/microphone/geolocation off, `Strict-Transport-Security: max-age=31536000`, and `Content-Security-Policy: frame-ancestors 'none'` (this alone stops framing). Also `poweredByHeader: false`.
2. A full CSP, first as `Content-Security-Policy-Report-Only`. Obstacles found: (a) `app/layout.tsx` has an inline script (`PRE_PAINT_SCRIPT`), and Next adds inline bootstrap scripts, so `script-src` needs nonces or hashes. Next's guide (bundled in `node_modules/next/dist/docs/app/guides/content-security-policy.md`) says nonces need a proxy and dynamic rendering for every page, which turns off static pages (`s-maxage=31536000` today); the experimental SRI option keeps static pages. (b) `lib/formula.ts` needs `'unsafe-eval'` (finding 3). (c) Charts, fonts (`next/font/local`, so same-origin) and CoinGecko/Upstox calls are server-side, so `connect-src 'self'` should be enough, to be confirmed in report-only mode.

## 2. No rate limit on most Upstox-backed routes (Medium)

Evidence: only `/api/quotes` (300/min per address) and `/api/candles` (90/min) call `makeLimiter`. These have none: `/api/margin`, `/api/option-quote`, `/api/option-marks`, `/api/option-candles`, `/api/options-chain`, `/api/buildup-bars`, `/api/buildup-window`, `/api/watchlist`, `/api/symbol-detail`, `/api/symbol-depth`, `/api/fno/snapshot`, `/api/fno-movers`, `/api/market-data`. The limiter is in memory, so on Vercel each instance counts alone (the file says so).

What protects them today: CDN `s-maxage` caching keyed by URL, server memo (`freshMemo`), and the call budget in `lib/upstox-budget.ts` (500/min, 2,000/30 min per family, refuses at 90%). The budget protects Upstox from us, but it also means a visitor who makes many distinct URLs can push a family to 90% and make everyone's prices or margin line "unavailable". `/api/margin` is the clearest: `qty` is any 1 to 9,999,999, each distinct `key`+`qty` is a CDN miss and one real Upstox POST (`fetchShortMargin` has no server memo). Repeated Upstox 429s can also pause or suspend the token (per Upstox's own docs, quoted in `lib/upstox-budget.ts`).

Proposed fix: (a) a Vercel Firewall rate-limit rule on `/api/*` (platform-level, shared across instances, no code); (b) the existing `makeLimiter` pattern on the routes above; (c) memoise `fetchShortMargin` per `key` and round `qty` to the lot size; (d) cap the number of distinct `expiry` values on `buildup-*`. This is availability, not data exposure: all of these routes return public market data.

## 3. `new Function` in the chart formula box (Low)

`lib/formula.ts` compiles the text typed in the "Custom formula" box with `new Function(...)`; its comment calls it "sandboxed", which is not true: the code can reach `window`, `document`, `fetch` and `localStorage`. Today the text is plain React state (`useState("")` in `ZestoxxProvider`), not read from the URL, storage or the server, so only the person typing can run it (self-XSS). It becomes a real XSS if a formula is ever saved, shared by link or restored from storage. It also forces `'unsafe-eval'` into any CSP. Fix: replace with a small expression parser (numbers, operators, `sma()`, `ema()`, the five series), no `eval`; and correct the comment.

## 4. `dangerouslySetInnerHTML` (Low)

Three uses. `app/layout.tsx:41` injects a constant script (safe). `components/fno/StrikeCompare.tsx:238` and the explainer list in `FnoView.tsx` render `lib/fno/explain.ts` strings that interpolate numbers (safe) and `name`, the underlying's name. Upstream validation limits an underlying to `/^[A-Z0-9&-]{1,20}$/` (`/api/options-chain`, `/api/fno/snapshot`), so it cannot carry markup today. Fix: HTML-escape `name` in `explain.ts`, or render the lines as React nodes.

## 5. `clientIp` (Low)

`lib/guest.ts:63` takes the first `x-forwarded-for` value, else `x-real-ip`. On Vercel the platform sets the header, so a client cannot choose it. On any other host or proxy it can be forged, which would defeat the guest-creation limit (30 per address per day) and the two limiters. Fix: document the Vercel assumption, and prefer Vercel's own `x-vercel-forwarded-for`/`request.ip` where available.

## 6. Cron secret comparison (Low)

`lib/cronAuth.ts` compares with `!==`. The practical timing risk over the network is very small. `claimSecretMatches` in `lib/guest.ts` already does it properly (SHA-256 then `timingSafeEqual`); reuse it. Good: with `CRON_SECRET` unset the routes answer 503 and run nothing (confirmed locally: `/api/cron/daily`, `/fiidii`, `/index-pe` all 503).

## 7 to 9. Smaller items (Low)

- `X-Powered-By: Next.js` is sent. Set `poweredByHeader: false`.
- `/api/prices/stats` (public, `no-store`) returns the per-instance Upstox call counts and limits. It helps an attacker watch the budget (finding 2). Restrict it to development or put it behind `CRON_SECRET`.
- `savePortfolio` stores `cash` from the browser as is (`typeof blob.cash === "number"`) and does not deep-validate `holdings` or `orderLog` entries. For a paper account this is by design and only affects the person's own account. If a leaderboard, sharing or real accounts are added, balances must be computed on the server.
- `PUT /api/portfolio` reads the whole body before checking the 1 MB cap; Vercel's 4.5 MB body limit bounds this. Check `content-length` first if cheap.

## 10. Dependencies

`npm audit` (after the Job B upgrade, branch `nextjs-security-upgrade`): 16 findings (1 critical, 7 high, 8 moderate); before it, 18 (2 critical, 8 high), including `next` and `sharp`. Production only (`--omit=dev`): 5 high: `prisma`, `@prisma/config`, `effect`, `deepmerge-ts` (Prisma's CLI/config chain; the fix is Prisma 8.0.1, a major) and `source-map-js` (patch fix available). The critical one is `cross-spawn` in dev tooling. None sits in a request path. `npm audit fix` (no `--force`) clears all but the Prisma chain; see `docs/nextjs-security-upgrade/report.md`.

`npm outdated` (current / latest): next 16.3.3 / 16.5.3 (fixed in Job B), react and react-dom 19.2.8 / 19.3.1, @playwright/test 1.65.0 / 1.66.1, tailwindcss 4.3.3 / 4.3.5, lucide-react 1.37.0 / 1.97.0, lightweight-charts 5.3.0 / 5.4.0, eslint 9.39.5 / 10.17.0 (9.39.5 is flagged "no longer supported" by npm), typescript 5.9.3 / 7.1.2, prisma and @prisma/client 6.19.3 / 8.0.1 and 7.10.1, @types/node 20 / 26. Only patch and minor updates are low-risk; the majors need their own jobs.

## 11. Secrets

- Client bundle: scanned all 68 files in `.next/static` and `public/` (5 files) for the actual Upstox token value (loaded from the local env file): 0 matches. No JWT-shaped string, no source maps. The names `DATABASE_URL`, `DIRECT_URL`, `CRON_SECRET`, `DEMO_CLAIM_SECRET`, `GUEST_IP_SECRET` do not appear in client code. `UPSTOX_ANALYTICS_TOKEN` appears twice, only as text in a message telling the owner what to set ("check that UPSTOX_ANALYTICS_TOKEN is set"). Harmless, but it tells visitors the variable name; reword if you prefer. No `NEXT_PUBLIC_*` variable exists.
- Git history (321 commits, all branches): searched for JWT-shaped strings, `ghp_`, `AKIA`, `sk_live_`, `xox`, `re_` keys, database URLs with a password, and assignments to the six variable names. No token or key shapes. Database-URL hits are placeholders: `.env.example`, `README.md`, and tests that use fake hosts (`example.com`, `prisma.io` look-alikes, user `zx_user`, `nobody`). The only `.env*` file ever committed is `.env.example`. This was pattern matching, so a secret in an unusual shape would not be found; if a token was ever pasted into a commit message or a PNG it would also be missed.
- `.gitignore` covers `.env*` except the example, and `*.pem`.

## 12. Cookies, authorisation, validation, logging (what holds up)

- `zx_guest`: set in `lib/guest.ts` (`setGuestCookie`) with `httpOnly`, `secure` (production), `sameSite: lax`, `path: /`, 1 year. The token is 32 random bytes (base64url), only its SHA-256 is stored, the cookie value is shape-checked before use. Not verified live (no database locally). Optional hardening: the `__Host-` name prefix, which also forbids a `Domain` attribute.
- Authorisation: every per-user route (`/api/portfolio`, `/api/account/*`) gets the user id from the cookie through `withGuest` and nowhere else, so there is no id in a URL or body to tamper with. Non-GET requests with a different `Origin` are refused (403), on top of SameSite. Responses are `private, no-store` with `Vary: Cookie`. A visitor with no cookie gets nothing and no account is made on read. `claim-demo` is off unless `DEMO_CLAIM_SECRET` is 24+ characters, then constant-time compared. Guest creation is limited to 30 per address per day, the address stored only as an HMAC.
- All other `/api` routes are public read-only market data; none writes.
- Input validation: instrument keys match `^(NSE_FO|BSE_FO|MCX_FO)\|\d{1,10}$`, symbols go through `isWatchSymbol`, underlyings through an allow-list or a strict pattern, dates through a regex, symbol lists capped (25 for quotes, 50 for option marks), portfolio lists and resting orders are filtered field by field. No SQL is built from input (Prisma). Probes locally: bad body 400, claim route 404 when off, `/.env` 404, traversal into `_next/static` 404.
- Logging: error paths log a tag and the error object; the cron routes log only the error name on purpose. Nothing was found that logs the token or an env value. Database errors from Prisma are logged whole in `/api/portfolio`; they do not normally include the password, but a connection error can name the host. Vercel logs are private.
- Cron: Vercel Cron sends the bearer token; with the variable unset the routes refuse.

## Suggested order of fixes

1. Static security headers and `poweredByHeader: false` (30 minutes, low risk; add `frame-ancestors 'none'`).
2. Vercel Firewall rate-limit rule on `/api/*`, then limiter on `/api/margin` with a server memo.
3. `npm audit fix` without `--force` on its own branch.
4. Replace `new Function`; escape `name`.
5. CSP in report-only mode, then enforce.

## Commands to check the Vercel preview (not run by me)

Replace `<preview-url>` with the preview's address:

```powershell
curl.exe -sI https://<preview-url>/
curl.exe -sI https://<preview-url>/api/tick-size?symbol=TCS
curl.exe -s -o NUL -w "%{http_code}" https://<preview-url>/api/cron/daily
```

Expected today: no `content-security-policy`; the cron route answers 401 (secret set) or 503 (secret not set), never 200.
