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
 * A host alone cannot always tell two databases apart: Prisma Postgres, for one, uses the same host names (pooled.db.prisma.io, db.prisma.io)
 * for every database. So there are two more optional variables, which hold fingerprints instead of hosts:
 *
 *   PRODUCTION_DB_FINGERPRINT  set for the PREVIEW environment only: the fingerprint(s) of the production database's URL(s).
 *   PREVIEW_DB_FINGERPRINT     set for the PRODUCTION environment only: the fingerprint(s) of the preview database's URL(s).
 *
 * The fingerprint of a connection URL is the first 10 characters of the SHA-256 of its host, user name, database name and password (in that
 * order, separated by a NUL character, user name, database name and password percent-decoded). The host may be shared, so the user name and
 * password are what tell the databases apart. It cannot be turned back into any of the four, and it is all that is ever printed of them.
 * Every build prints one line with the fingerprints of DATABASE_URL and DIRECT_URL (`fingerprintLine`), so the production ones can be read
 * from the build log of a Production deployment. Both URLs have their own fingerprint, so list both of them (separated by commas).
 *
 * `DATABASE_URL` (the app) and `DIRECT_URL` (migrations) are both checked. What this file prints is a host name and the name of the variable,
 * never a user name, a password or a whole URL, and if a host cannot be read out of a URL with certainty nothing of that URL is printed at all.
 *
 * The host lists do nothing unless the variable for the deployment's side is set, so a local `.env` with none of them behaves exactly as before.
 * List BOTH hosts of a database (its pooled host and its direct host): a URL on a host that is not listed is not caught.
 *
 * One more rule, for a production deployment only: DATABASE_URL must be set, or the build stops (nothing could be saved). A preview without
 * DATABASE_URL is not stopped: it builds with a notice, and the app tells the visitor that changes are not saved (see components/SaveNotice.tsx).
 *
 * "Production" is `VERCEL_ENV === "production"`, the same test vercel.json uses to decide whether to run migrations. Where VERCEL_ENV is not set
 * (local development, tests) none of the above applies except the host lists.
 */

import { createHash } from "node:crypto";

export type GuardEnv = Record<string, string | undefined>;
export type GuardVerdict = { ok: true } | { ok: false; message: string };

const BOTH_HOSTS = "List both the pooled host and the direct host of the database";
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

const isBlank = (v: string | undefined): boolean => v === undefined || v.trim() === "";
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

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The four parts a fingerprint is made of, or null when the URL cannot be read with certainty (the same rule as `hostsOfUrl`). */
function partsOfUrl(url: string): { host: string; user: string; database: string; password: string } | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)([\s\S]*)$/i.exec(url.trim());
  const hosts = hostsOfUrl(url);
  if (!m || hosts === null) return null;
  const authority = m[1];
  const at = authority.lastIndexOf("@");
  const userinfo = at >= 0 ? authority.slice(0, at) : "";
  const colon = userinfo.indexOf(":");
  const user = colon >= 0 ? userinfo.slice(0, colon) : userinfo;
  const password = colon >= 0 ? userinfo.slice(colon + 1) : "";
  const path = /^\/([^?#]*)/.exec(m[2]);
  return { host: hosts.join(","), user: safeDecode(user), database: safeDecode(path ? path[1] : ""), password: safeDecode(password) };
}

/**
 * A short, one-way fingerprint of a database URL: the first 10 hex characters of the SHA-256 of host, user name, database name and password,
 * or null when the URL cannot be read. Two databases that share a host have different fingerprints as soon as their user name, database name or
 * password differ. Query parameters (`sslmode`, `schema`, `pgbouncer`) and the port are not part of it.
 */
export function fingerprintOfUrl(url: string): string | null {
  const p = partsOfUrl(url);
  if (p === null) return null;
  return createHash("sha256").update([p.host, p.user, p.database, p.password].join("\u0000"), "utf8").digest("hex").slice(0, 10);
}

/** True when a URL carries neither a user name nor a password, so its fingerprint cannot tell databases on one host apart. */
function lacksCredentials(url: string): boolean {
  const p = partsOfUrl(url);
  return p !== null && p.user === "" && p.password === "";
}

const FINGERPRINT = /^[0-9a-f]{10,64}$/;

/** The fingerprints in `PRODUCTION_DB_FINGERPRINT` / `PREVIEW_DB_FINGERPRINT`: separated by commas, spaces or semicolons; `bad` counts entries that are not one. */
export function fingerprintsOfList(value: string | undefined): { prints: string[]; bad: number } {
  const prints: string[] = [];
  let bad = 0;
  for (const entry of (value ?? "").split(/[\s,;]+/).filter(Boolean)) {
    const e = entry.toLowerCase();
    if (FINGERPRINT.test(e)) prints.push(e);
    else bad++;
  }
  return { prints, bad };
}

/** The line every build prints, so the production fingerprints can be read from a Production build log. Never anything but the fingerprints. */
export function fingerprintLine(env: GuardEnv): string {
  const of = (name: string): string => {
    const url = env[name];
    if (url === undefined || url.trim() === "") return "not set";
    return fingerprintOfUrl(url) ?? "unreadable";
  };
  return `Database fingerprint (DATABASE_URL): ${of("DATABASE_URL")}; (DIRECT_URL): ${of("DIRECT_URL")}`;
}

/** Notes for the build log when a fingerprint is weaker than it looks: the URL has no user name or password to tell databases on one host apart. */
export function fingerprintNotes(env: GuardEnv): string[] {
  const notes: string[] = [];
  for (const name of ["DATABASE_URL", "DIRECT_URL"]) {
    const url = env[name];
    if (url !== undefined && url.trim() !== "" && lacksCredentials(url)) notes.push(`${name} has no user name or password, so its fingerprint cannot tell two databases on the same host apart.`);
  }
  return notes;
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
  if (production && isBlank(env.DATABASE_URL)) {
    return { ok: false, message: "This is a production deployment, but DATABASE_URL is not set, so it could not save anything. Refusing to build or start. In Vercel, set DATABASE_URL for the Production environment (the pooled connection URL of the production database), then build again." };
  }
  const listVar = production ? "PREVIEW_DB_HOST" : "PRODUCTION_DB_HOST";
  const fpVar = production ? "PREVIEW_DB_FINGERPRINT" : "PRODUCTION_DB_FINGERPRINT";
  const listed = hostsOfList(env[listVar]);
  const printed = fingerprintsOfList(env[fpVar]);
  if (listed.hosts.length === 0 && listed.bad === 0 && printed.prints.length === 0 && printed.bad === 0) return { ok: true }; // neither set: no guard for this side
  if (printed.bad > 0) {
    return { ok: false, message: `${fpVar} has ${printed.bad} entr${printed.bad === 1 ? "y" : "ies"} that ${printed.bad === 1 ? "is" : "are"} not a fingerprint, so the database cannot be checked. A fingerprint is 10 hexadecimal characters (0-9, a-f), as printed in the build log line "Database fingerprint (DATABASE_URL): ...". Separate several with commas, then build again.` };
  }
  if (listed.bad > 0) {
    return { ok: false, message: `${listVar} has ${listed.bad} entr${listed.bad === 1 ? "y" : "ies"} that ${listed.bad === 1 ? "is" : "are"} not a host name, so the database cannot be checked. Set it to host names only, separated by commas (for example db.example.com), then build again.` };
  }
  for (const name of ["DATABASE_URL", "DIRECT_URL"]) {
    const url = env[name];
    if (url === undefined || url.trim() === "") continue;
    const hosts = hostsOfUrl(url);
    if (hosts === null) {
      return { ok: false, message: `${name} is set, but no host name could be read from it, so it cannot be compared with ${listed.hosts.length > 0 ? listVar : fpVar}. Check its value in Vercel (a password with / # ? or @ in it must be percent-encoded), then build again.` };
    }
    const hit = hosts.find((h) => listed.hosts.includes(h));
    if (hit !== undefined) {
      return production
        ? { ok: false, message: `This is a production deployment, but ${name} points at ${hit}, which PREVIEW_DB_HOST lists as the preview database. Refusing to build or start, so production can never run on the preview database. In Vercel, check the Production value of ${name}. ${BOTH_HOSTS} in PREVIEW_DB_HOST.` }
        : { ok: false, message: `This is not a production deployment, but ${name} points at ${hit}, which PRODUCTION_DB_HOST lists as the production database. Refusing to build or start, so a preview can never read or change production data. In Vercel, give the Preview environment its own ${name}, the preview database's. ${BOTH_HOSTS} in PRODUCTION_DB_HOST, so that a URL on either one is caught.` };
    }
    if (printed.prints.length > 0) {
      const fp = fingerprintOfUrl(url);
      if (fp === null) return { ok: false, message: `${name} is set, but it cannot be read, so its fingerprint cannot be compared with ${fpVar}. Check its value in Vercel, then build again.` };
      if (printed.prints.some((p) => fp.startsWith(p) || p.startsWith(fp))) {
        return production
          ? { ok: false, message: `This is a production deployment, but ${name} has fingerprint ${fp}, which PREVIEW_DB_FINGERPRINT lists as the preview database. Refusing to build or start, so production can never run on the preview database. In Vercel, check the Production value of ${name}.` }
          : { ok: false, message: `This is not a production deployment, but ${name} has fingerprint ${fp}, which PRODUCTION_DB_FINGERPRINT lists as the production database. Refusing to build or start, so a preview can never read or change production data. In Vercel, give the Preview environment its own ${name}, the preview database's.` };
      }
    }
  }
  return { ok: true };
}

/** For the build step: a one-line notice when a preview build has nothing to check against (not an error). */
export function unguardedNotice(env: GuardEnv): string | null {
  if (env.VERCEL_ENV !== "preview") return null;
  return hostsOfList(env.PRODUCTION_DB_HOST).hosts.length === 0 && fingerprintsOfList(env.PRODUCTION_DB_FINGERPRINT).prints.length === 0
    ? "PRODUCTION_DB_HOST is not set (and neither is PRODUCTION_DB_FINGERPRINT) for this preview, so nothing stops it from using the production database. Set them in Vercel for the Preview environment: PRODUCTION_DB_HOST listing both the pooled host and the direct host of the production database, or PRODUCTION_DB_FINGERPRINT when the databases share their hosts (see README, \"A separate database for previews\")."
    : null;
}

/** For the build step: a one-line notice when a preview has no DATABASE_URL (it builds, but cannot save; the app says so to the visitor). Not an error. */
export function missingDatabaseNotice(env: GuardEnv): string | null {
  if (env.VERCEL_ENV !== "preview" || !isBlank(env.DATABASE_URL)) return null;
  return "DATABASE_URL is not set for this preview, so it cannot save anything: the app will show a \"couldn't save\" notice on every change. Set it in Vercel for the Preview environment to the preview database's pooled URL (see README, \"A separate database for previews\").";
}

/** Throws, after logging the same plain message, when this deployment is pointed at the wrong side's database. Called when the database client is made. */
export function assertDatabaseAllowed(env: GuardEnv = process.env): void {
  const verdict = checkDatabase(env);
  if (verdict.ok) return;
  console.error(`[db-guard] ${verdict.message}`);
  throw new Error(`db-guard: ${verdict.message}`);
}
