/**
 * Build step (vercel.json and `npm run build`): stop the build, with a plain message, when this deployment is pointed at the wrong side's database
 * (a preview on the production database, or production on the preview database). See lib/db-guard.ts. Prints host names and fingerprints only, never
 * credentials. Every build also prints one line with the fingerprints of DATABASE_URL and DIRECT_URL, so a Production build log shows the
 * fingerprints to put in PRODUCTION_DB_FINGERPRINT.
 *
 *   tsx --tsconfig tsconfig.json scripts/check-db-guard.ts
 */
import { loadEnvConfig } from "@next/env";
import { checkDatabase, fingerprintLine, fingerprintNotes, unguardedNotice } from "../lib/db-guard";

// the same .env files Next itself reads (on Vercel there are none, and what Vercel set is never overridden)
loadEnvConfig(process.cwd());

console.log(fingerprintLine(process.env));
for (const note of fingerprintNotes(process.env)) console.log(`[db-guard] ${note}`);

const verdict = checkDatabase(process.env);
if (!verdict.ok) {
  console.error(`\n[db-guard] ${verdict.message}\n`);
  process.exit(1);
}
const notice = unguardedNotice(process.env);
console.log(notice ? `[db-guard] ${notice}` : "[db-guard] ok");
