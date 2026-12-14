/**
 * Build step (vercel.json and `npm run build`): stop the build, with a plain message, when this deployment is pointed at the wrong side's database
 * (a preview on the production database, or production on the preview database). See lib/db-guard.ts. Prints host names and fingerprints only, never
 * credentials. Every build also prints one line with the fingerprints of DATABASE_URL and DIRECT_URL, so a Production build log shows the
 * fingerprints to put in PRODUCTION_DB_FINGERPRINT.
 *
 *   tsx --tsconfig tsconfig.json scripts/check-db-guard.ts
 */
import { loadEnvConfig } from "@next/env";
import { checkDatabase, fingerprintLine, fingerprintNotes, missingDatabaseNotice, unguardedNotice } from "../lib/db-guard";

// the same .env files Next itself reads (on Vercel there are none, and what Vercel set is never overridden)
loadEnvConfig(process.cwd());

console.log(fingerprintLine(process.env));
for (const note of fingerprintNotes(process.env)) console.log(`[db-guard] ${note}`);

const verdict = checkDatabase(process.env);
if (!verdict.ok) {
  console.error(`\n[db-guard] ${verdict.message}\n`);
  process.exit(1);
}
const notices = [unguardedNotice(process.env), missingDatabaseNotice(process.env)].filter((n): n is string => n !== null);
if (notices.length === 0) console.log("[db-guard] ok");
for (const n of notices) console.log(`[db-guard] ${n}`);
