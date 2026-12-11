/**
 * Keeps a preview deployment away from the production database, and the other way round.
 *
 * Two optional variables, both plain host names (no secrets), set in Vercel:
 *
 *   PRODUCTION_DB_HOST  set for the PREVIEW environment only: the host(s) of the production database.
 *                       A deployment that is not production must not use a database on one of them.
 *   PREVIEW_DB_HOST     set for the PRODUCTION environment only: the host(s) of the preview database.
 *                       A production deployment must not use a database on one of them.
 *
 * Several hosts are separated by commas (a database often has a pooled host and a direct host). Each entry is a host name, with an optional port,
 * or a whole connection URL. Hosts are compared in lower case.
 *
 * `DATABASE_URL` (the app) and `DIRECT_URL` (migrations) are both checked. What this file prints is a host name and the name of the variable,
 * never a user name, a password or a whole URL, and if a host cannot be read out of a URL with certainty nothing of that URL is printed at all.
 *
 * Nothing here runs unless the variable for the deployment's side is set, so a local `.env` with none of them behaves exactly as before.
 * "Production" is `VERCEL_ENV === "production"`, the same test vercel.json uses to decide whether to run migrations.
 */

export type GuardEnv = Record<string, string | undefined>;
export type GuardVerdict = { ok: true } | { ok: false; message: string };

const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const IPV6 = /^[0-9a-f:.]+$/;

/** A host name read from `[ipv6]:port`, `host:port` or `host`; null when it is not one (nothing of the text is ever echoed). */
function cleanHost(raw: string): string | null {
  let h = raw.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    if (end < 0) return null;
    const inner = h.slice(1, end);
    return IPV6.test(inner) && inner.includes(":") ? inner : null;
  }
  h = h.replace(/:\d*$/, "").replace(/\.$/, "");
  return HOST.test(h) ? h : null;
}

/**
 * The host name(s) of a connection URL (`postgresql://user:pw@host:5432/db?...`, also `prisma+postgres://...`; a URL may list several hosts
 * separated by commas), or null when they cannot be read with certainty. The user name and password are only ever skipped over.
 */
export function hostsOfUrl(url: string): string[] | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url.trim());
  if (!m) return null;
  let authority = m[1];
  const at = authority.lastIndexOf("@");
  if (at >= 0) authority = authority.slice(at + 1);
  if (authority === "") return null;
  const hosts: string[] = [];
  for (const part of authority.split(",")) {
    const h = cleanHost(part);
    if (h === null) return null; // e.g. a "/" or "#" inside a password cut the URL short: do not guess, and do not print what was cut
    hosts.push(h);
  }
  return hosts;
}

/** The hosts in `PRODUCTION_DB_HOST` / `PREVIEW_DB_HOST`: entries separated by commas, spaces or semicolons; `bad` counts entries that are not hosts. */
export function hostsOfList(value: string | undefined): { hosts: string[]; bad: number } {
  const hosts: string[] = [];
  let bad = 0;
  for (const entry of (value ?? "").split(/[\s,;]+/).filter(Boolean)) {
    const found = entry.includes("://") ? hostsOfUrl(entry) : (() => { const h = cleanHost(entry); return h === null ? null : [h]; })();
    if (found === null) bad++;
    else hosts.push(...found);
  }
  return { hosts, bad };
}

export function checkDatabase(env: GuardEnv): GuardVerdict {
  const production = env.VERCEL_ENV === "production";
  const listVar = production ? "PREVIEW_DB_HOST" : "PRODUCTION_DB_HOST";
  const listed = hostsOfList(env[listVar]);
  if (listed.hosts.length === 0 && listed.bad === 0) return { ok: true }; // not set: no guard for this side
  if (listed.bad > 0) {
    return { ok: false, message: `${listVar} has ${listed.bad} entr${listed.bad === 1 ? "y" : "ies"} that ${listed.bad === 1 ? "is" : "are"} not a host name, so the database cannot be checked. Set it to host names only, separated by commas (for example db.example.com), then build again.` };
  }
  for (const name of ["DATABASE_URL", "DIRECT_URL"]) {
    const url = env[name];
    if (url === undefined || url.trim() === "") continue;
    const hosts = hostsOfUrl(url);
    if (hosts === null) {
      return { ok: false, message: `${name} is set, but no host name could be read from it, so it cannot be compared with ${listVar}. Check its value in Vercel (a password with / # ? or @ in it must be percent-encoded), then build again.` };
    }
    const hit = hosts.find((h) => listed.hosts.includes(h));
    if (hit !== undefined) {
      return production
        ? { ok: false, message: `This is a production deployment, but ${name} points at ${hit}, which PREVIEW_DB_HOST lists as the preview database. Refusing to build or start, so production can never run on the preview database. In Vercel, check the Production value of ${name}.` }
        : { ok: false, message: `This is not a production deployment, but ${name} points at ${hit}, which PRODUCTION_DB_HOST lists as the production database. Refusing to build or start, so a preview can never read or change production data. In Vercel, give the Preview environment its own ${name}, the preview database's.` };
    }
  }
  return { ok: true };
}

/** For the build step: a one-line notice when a preview build has nothing to check against (not an error). */
export function unguardedNotice(env: GuardEnv): string | null {
  if (env.VERCEL_ENV !== "preview") return null;
  return hostsOfList(env.PRODUCTION_DB_HOST).hosts.length === 0
    ? "PRODUCTION_DB_HOST is not set for this preview, so nothing stops it from using the production database. Set it in Vercel for the Preview environment (see README, \"A separate database for previews\")."
    : null;
}

/** Throws, after logging the same plain message, when this deployment is pointed at the wrong side's database. Called when the database client is made. */
export function assertDatabaseAllowed(env: GuardEnv = process.env): void {
  const verdict = checkDatabase(env);
  if (verdict.ok) return;
  console.error(`[db-guard] ${verdict.message}`);
  throw new Error(`db-guard: ${verdict.message}`);
}
