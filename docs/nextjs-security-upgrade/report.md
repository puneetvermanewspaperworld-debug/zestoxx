# Next.js security upgrade: 16.3.3 to 16.5.3

Branch `nextjs-security-upgrade`. Written 30 Dec 2026. Nothing was merged.

## 1. Versions

| Package | Before (package.json = lockfile) | After |
|---|---|---|
| next | 16.3.3 (exact pin) | 16.5.3 (exact pin) |
| react / react-dom | 19.2.8 / 19.2.8 | unchanged |
| eslint-config-next | 16.3.3 (exact) | 16.5.3 (exact) |
| @next/env, @next/swc, @next/eslint-plugin-next | 16.3.3 | 16.5.3 |
| eslint | ^9 (9.39.5 installed) | unchanged |

Other lockfile changes, all pulled in by the two bumps (nothing else was touched). Publish dates from the npm registry, checked on 30 Dec:

| Package | Change | Published |
|---|---|---|
| next 16.5.3, eslint-config-next 16.5.3, @next/eslint-plugin-next 16.5.3 | bump | 17 Dec (13 days old) |
| @next/safe-image-optimization 0.0.5 (new, used by next's image optimiser) | added | 30 Nov |
| sharp 0.35.4 to 0.35.6 and its @img/* binaries (1.3.3 to 1.3.5) | transitive | 28 Nov |
| fastq 1.20.3 to 1.20.5 | transitive | 14 Dec |
| @swc/helpers 0.5.23 to 0.5.24 | transitive | 4 Nov |
| semver (inside sharp) 7.8.5 to 7.8.6 | transitive | 2 Nov |

Nothing in the diff was published in the last few days. 16.5.3 is the `latest` tag; 16.6.0 exists only as canary and was not used. 16.5.2 (15 Dec) was the first patched release of the 15 Dec advisories; 16.5.3 is the newest stable on 16.x.

## 2. Advisories and whether Zestoxx is affected

Source: nextjs.org security pages and GitHub Security Advisories, read on 30 Dec 2026 (the npm page itself refused automated fetches). Affected ranges are as published; every one of them includes 16.3.3. "Used" is from searching this repo, not from the advisory.

| Release / advisory | What | Zestoxx uses the feature? | Exposure |
|---|---|---|---|
| 22 Sep: CVE-2026-94545 (GHSA-vcvr-r3jv-pc5j), Critical 9.5, 16.2.0 to 16.3.5, fixed 16.3.6 | RCE in `next/og` `ImageResponse` on Node | No. No `next/og`, `ImageResponse` or `opengraph-image` anywhere | Low |
| 14 Oct (fixed 16.4.1): CVE-2026-96889, Critical 9.5 | RCE in the Image Optimization API with SVG | No `next/image` import, no `images` config. Images are served as plain files. Vercel runs its own optimiser on its platform | Low |
| 14 Oct: GHSA-673q-mjm6-r5xr (Critical), `use cache` typed arrays; GHSA-p3m5-59mp-jv5r Server Actions DoS | | No `"use cache"`, no Cache Components, no Server Actions (`"use server"` not found) | None |
| 3 Nov (fixed 16.4.5): CVE-2026-119348 cross-client response injection (self-hosted) | | Runs on Vercel, not self-hosted | Low |
| 3 Nov: CVE-2026-119349/-119350/-119790/-119351 (`use cache` / Cache Components) | | Not used | None |
| 3 Nov: CVE-2026-119347 SVG rejection bypass in image optimisation; CVE-2026-119346 HttpOnly cookie exposure on Edge runtime routes | | No `next/image`; no Edge runtime route (`runtime = "edge"` not found) | None |
| 15 Dec (fixed 16.5.2): CVE-2026-154799 (High 8.2) and -154800 (High), image optimisation DoS with crafted PNG / TIFF | | No `next/image` | Low |
| 15 Dec: CVE-2026-154801 (High) DoS on automatic HEAD of streaming Route Handlers | | 28 route handlers, none stream | Low |
| 15 Dec: CVE-2026-154807 (Mod) Turbopack `next/font/google` CA trust | | Only `next/font/local` | None |
| 15 Dec: CVE-2026-154810 (Mod) XSS through cross-origin Link prefetch | | `next/link` used in 18 files, all with fixed `/app/...` paths | Low |
| 15 Dec: CVE-2026-154808 (High) unsafe `distDir` | | Default `.next` | None |
| 15 Dec: CVE-2026-154809 (Mod) middleware/proxy auth bypass with duplicate query params | | No middleware or proxy file | None |
| 15 Dec: CVE-2026-154798 (High) platform credential disclosure via Server Action redirect chains | | No Server Actions | None |

Answers to the questions asked:
- Was Zestoxx affected? The installed version (16.3.3) was inside the affected range of every advisory above, so yes in the version sense.
- Did it use the vulnerable features? No for all the Critical ones (ImageResponse, image optimiser, `use cache`, Server Actions). Features Zestoxx does use are route handlers (28), App Router pages, `next/link`, `next/font/local`, `next/headers`-style cookies, and one `fetch` with `next: { revalidate: 3600 }` (`lib/upstox.ts`). Only the streaming-HEAD and Link-prefetch items touch those, and neither is reachable in a way that matters here (no streaming routes; fixed link targets).
- Is Turbopack involved? It is the default builder in Next 16 and the build used it. Only the `next/font/google` item concerns it; not used.

Conclusion: real exposure was low, but the upgrade is still worth doing because it clears every published advisory for the line and `npm audit` stops reporting `next`.

## 3. Breaking changes from 16.3 to 16.5

From the docs bundled with the installed package (`node_modules/next/dist/docs/app/guides/upgrading/version-16.md`): two experimental flags were removed, `experimental.appNewScrollHandler` (16.4.0) and `experimental.lockDistDir` (16.5.0). `next.config.ts` sets only `serverExternalPackages`, so neither applies. `eslint-config-next` 16.4+ also supports ESLint 10; we stay on ESLint 9. No codemod is needed and no source file changed.

## 4. npm audit

Before (old lockfile): 18 findings: 2 critical, 8 high, 8 moderate, including `next` (critical, 16.0.0 to 16.4.4, 17 advisories) and `sharp` (high, <0.35.5).

After: 16 findings: 1 critical, 7 high, 8 moderate. `next` and `sharp` are gone. Production dependencies only (`npm audit --omit=dev`): 5 high.

| Package | Severity | Where | Fix |
|---|---|---|---|
| prisma (direct), @prisma/config, effect, deepmerge-ts | high | Prisma CLI/config chain | `prisma@8.0.1` is a MAJOR upgrade; not done. These are used by the Prisma CLI at build time, not by request handling |
| source-map-js | high | via postcss (next / tailwind) | `npm audit fix` available (patch) |
| cross-spawn | critical | dev tooling (Windows batch spawn) | `npm audit fix` available |
| brace-expansion, minimatch, semver, @typescript-eslint/*, typescript-eslint, zod | high/moderate | dev tooling / transitive | `npm audit fix` available |

Decision: I did not run `npm audit fix` or `--force`. The task was the Next.js upgrade; unrelated lockfile churn would make the diff harder to review. A separate small branch running `npm audit fix` (no `--force`) would clear everything except the Prisma major. The Prisma 6 to 8 move needs its own job and a database-compatibility check, which I cannot do here (no database access by instruction).

## 5. npm `ignore-scripts`

Question: can Zestoxx install with `ignore-scripts=true`? Tested in a throwaway worktree (since removed): `npm ci --ignore-scripts`, then `npx prisma generate`, `tsc --noEmit`, unit tests, `npm run build`.

- Result: works, with one change in workflow. `npm ci --ignore-scripts` also skips the root `postinstall: prisma generate`, so the Prisma client is missing until `npx prisma generate` is run (tsc fails with "no exported member PrismaClient" before that). After it, tsc exit 0, tests pass, build succeeds.
- Packages with install scripts (`npm install-scripts ls`): esbuild, prisma, @prisma/client, @prisma/engines, unrs-resolver. esbuild and unrs-resolver ship platform binaries as optional dependencies, so their scripts are only fallbacks; they ran fine without them. Prisma's engines were fetched by `prisma generate` itself.
- Vercel: the build command already runs `prisma generate` explicitly (`package.json` build script and `vercel.json`), so deploys would not break.
- Playwright has no install script; browsers come from `npx playwright install` or the installed Chrome (the config uses `channel: "chrome"`). I did not run the e2e suite under `ignore-scripts`.
- Recommendation: feasible. To adopt it, add an `.npmrc` with `ignore-scripts=true` (or use npm 11's `npm install-scripts approve` for the five packages) and add "run `npx prisma generate`" to the setup notes. Not changed in this branch, because it changes every developer's and Vercel's install behaviour and should be your decision.

## 6. Checks run

tsc 0 errors; eslint 0 errors (2 existing warnings in e2e files); `npm run build` succeeds on 16.5.3 with Turbopack. The full gate result is in `docs/queue-report-30dec.md` on branch `queue-report-30dec`.

## 7. After merging

Vercel builds by itself. On the preview, load the app and a trade page, and confirm the logs show no new warnings. No environment variable or database change is involved.
