import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { assertDatabaseAllowed, checkDatabase, fingerprintLine, fingerprintNotes, fingerprintOfUrl, fingerprintsOfList, hostsOfList, hostsOfUrl, missingDatabaseNotice, unguardedNotice } from "./db-guard";

/**
 * The guard that keeps a preview away from the production database (and production off the preview database). Fake URLs only: nothing here
 * connects to anything. The secret in each fake URL is "hunter2": it must never come back out in a message.
 */
const PROD = "postgresql://zx_user:hunter2@db.prod.example.com:5432/zestoxx?sslmode=require";
const PROD_POOLED = "postgresql://zx_user:hunter2@pooled.prod.example.com/zestoxx?sslmode=require";
const PREV = "postgresql://zx_user:hunter2@db.preview.example.com:5432/zestoxx?sslmode=require";

const msg = (v: ReturnType<typeof checkDatabase>): string => (v.ok ? "" : v.message);

describe("reading hosts out of URLs, never anything else", () => {
  it("reads the host of ordinary Postgres URLs, in lower case, without port, user or password", () => {
    assert.deepEqual(hostsOfUrl(PROD), ["db.prod.example.com"]);
    assert.deepEqual(hostsOfUrl("postgres://u:p@DB.Example.COM/x"), ["db.example.com"]);
    assert.deepEqual(hostsOfUrl("postgresql://localhost:5432/zestoxx"), ["localhost"]);
    assert.deepEqual(hostsOfUrl("postgresql://u:p@db.example.com./x"), ["db.example.com"]);
    assert.deepEqual(hostsOfUrl("postgresql://u:p@[::1]:5432/x"), ["::1"]);
    assert.deepEqual(hostsOfUrl("prisma+postgres://accelerate.example.net/?api_key=hunter2"), ["accelerate.example.net"]);
    assert.deepEqual(hostsOfUrl("postgresql://u:p@a.example.com:5432,b.example.com:5433/x"), ["a.example.com", "b.example.com"]);
  });
  it("takes the host after the last @, so an @ in a password does not fool it", () => {
    assert.deepEqual(hostsOfUrl("postgresql://u:p@ss@db.example.com/x"), ["db.example.com"]);
  });
  it("does not guess when the URL is cut short by a / # or ? inside a password", () => {
    assert.equal(hostsOfUrl("postgresql://u:pa/ss@db.example.com/x"), null);
    assert.equal(hostsOfUrl("postgresql://u:pa#ss@db.example.com/x"), null);
    assert.equal(hostsOfUrl("postgresql://u:pa?ss@db.example.com/x"), null);
  });
  it("answers null for text that is not a URL, or has no host", () => {
    assert.equal(hostsOfUrl("not a url"), null);
    assert.equal(hostsOfUrl(""), null);
    assert.equal(hostsOfUrl("postgresql:///zestoxx?host=/var/run/postgresql"), null);
  });
  it("reads a list of hosts: commas, spaces, ports, whole URLs; and counts what is not a host", () => {
    assert.deepEqual(hostsOfList(" db.prod.example.com , POOLED.prod.example.com:6543 ;other.example.com"), { hosts: ["db.prod.example.com", "pooled.prod.example.com", "other.example.com"], bad: 0 });
    assert.deepEqual(hostsOfList(PROD), { hosts: ["db.prod.example.com"], bad: 0 });
    assert.deepEqual(hostsOfList(undefined), { hosts: [], bad: 0 });
    assert.deepEqual(hostsOfList("   "), { hosts: [], bad: 0 });
    assert.deepEqual(hostsOfList("db.example.com, not_a_host!"), { hosts: ["db.example.com"], bad: 1 });
  });
});

describe("a preview (any deployment that is not production)", () => {
  const env = (url: string, extra: Record<string, string> = {}) => ({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com,pooled.prod.example.com", DATABASE_URL: url, ...extra });

  it("is refused when DATABASE_URL is on a production host, and the message names the host and the variable but not the credentials", () => {
    const v = checkDatabase(env(PROD));
    assert.equal(v.ok, false);
    assert.match(msg(v), /not a production deployment/);
    assert.match(msg(v), /DATABASE_URL points at db\.prod\.example\.com/);
    assert.match(msg(v), /PRODUCTION_DB_HOST/);
    for (const secret of ["hunter2", "zx_user", "postgresql://", "sslmode", "zestoxx?"]) assert.ok(!msg(v).includes(secret), `the message must not contain ${secret}`);
  });
  it("is refused on the second (pooled) production host as well, whatever the case of the URL", () => {
    assert.equal(checkDatabase(env(PROD_POOLED)).ok, false);
    assert.equal(checkDatabase(env(PROD.replace("db.prod", "DB.PROD"))).ok, false);
  });
  it("is refused when only DIRECT_URL (migrations) is on a production host", () => {
    const v = checkDatabase(env(PREV, { DIRECT_URL: PROD }));
    assert.equal(v.ok, false);
    assert.match(msg(v), /DIRECT_URL points at db\.prod\.example\.com/);
    assert.ok(!msg(v).includes("hunter2"));
  });
  it("is refused for development (vercel dev) and for no VERCEL_ENV at all, when the production host is listed", () => {
    assert.equal(checkDatabase({ ...env(PROD), VERCEL_ENV: "development" }).ok, false);
    const { VERCEL_ENV: _drop, ...none } = env(PROD);
    void _drop;
    assert.equal(checkDatabase(none).ok, false);
  });
  it("passes on the preview database, with or without a DIRECT_URL on it", () => {
    assert.equal(checkDatabase(env(PREV)).ok, true);
    assert.equal(checkDatabase(env(PREV, { DIRECT_URL: PREV })).ok, true);
  });
  it("passes on a local database, which is what a developer's .env has", () => {
    assert.equal(checkDatabase(env("postgresql://me:pw@localhost:5432/zestoxx")).ok, true);
    assert.equal(checkDatabase({ DATABASE_URL: "postgresql://me:pw@localhost:5432/zestoxx", DIRECT_URL: "postgresql://me:pw@localhost:5432/zestoxx" }).ok, true);
  });
  it("does nothing at all when PRODUCTION_DB_HOST is not set (empty, spaces or missing): the setup before the guard behaves as it did", () => {
    for (const value of [undefined, "", "   "]) {
      assert.equal(checkDatabase({ VERCEL_ENV: "preview", DATABASE_URL: PROD, DIRECT_URL: PROD, PRODUCTION_DB_HOST: value }).ok, true);
    }
    assert.equal(checkDatabase({}).ok, true);
  });
  it("does not use PREVIEW_DB_HOST: a preview may be on the preview database", () => {
    assert.equal(checkDatabase({ VERCEL_ENV: "preview", PREVIEW_DB_HOST: "db.preview.example.com", DATABASE_URL: PREV }).ok, true);
  });
  it("is refused when DATABASE_URL has no readable host, without printing any of it", () => {
    const v = checkDatabase(env("postgresql://zx_user:hun/ter2@db.prod.example.com/zestoxx"));
    assert.equal(v.ok, false);
    assert.match(msg(v), /DATABASE_URL is set, but no host name could be read from it/);
    for (const secret of ["hunter2", "hun", "zx_user", "db.prod.example.com"]) assert.ok(!msg(v).includes(secret), `the message must not contain ${secret}`);
  });
  it("is refused when PRODUCTION_DB_HOST itself is wrong (a pasted URL, a typo), without printing it", () => {
    const v = checkDatabase(env(PREV, { PRODUCTION_DB_HOST: "db.prod.example.com, postgresql://zx_user:hun/ter2@x/y" }));
    assert.equal(v.ok, false);
    assert.match(msg(v), /PRODUCTION_DB_HOST has 1 entry that is not a host name/);
    assert.ok(!msg(v).includes("hun") && !msg(v).includes("zx_user"));
  });
  it("ignores an unset DATABASE_URL (nothing to protect; the database client says so itself where it is used)", () => {
    assert.equal(checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com" }).ok, true);
  });
});

describe("production", () => {
  const env = (url: string, extra: Record<string, string> = {}) => ({ VERCEL_ENV: "production", PREVIEW_DB_HOST: "db.preview.example.com", DATABASE_URL: url, ...extra });

  it("is refused when DATABASE_URL is on the preview host, with a message that names the host and variable only", () => {
    const v = checkDatabase(env(PREV));
    assert.equal(v.ok, false);
    assert.match(msg(v), /This is a production deployment/);
    assert.match(msg(v), /DATABASE_URL points at db\.preview\.example\.com/);
    assert.match(msg(v), /PREVIEW_DB_HOST/);
    for (const secret of ["hunter2", "zx_user", "postgresql://"]) assert.ok(!msg(v).includes(secret));
  });
  it("is refused when only DIRECT_URL is on the preview host (the build would migrate the wrong database)", () => {
    assert.equal(checkDatabase(env(PROD, { DIRECT_URL: PREV })).ok, false);
  });
  it("passes on the production database", () => {
    assert.equal(checkDatabase(env(PROD, { DIRECT_URL: PROD })).ok, true);
  });
  it("does nothing when PREVIEW_DB_HOST is not set, and ignores PRODUCTION_DB_HOST (that one is for previews)", () => {
    assert.equal(checkDatabase({ VERCEL_ENV: "production", DATABASE_URL: PREV }).ok, true);
    assert.equal(checkDatabase({ VERCEL_ENV: "production", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: PROD }).ok, true);
  });
});

describe("the notice and the throw", () => {
  it("a preview build without PRODUCTION_DB_HOST gets a one-line notice; nothing else does", () => {
    assert.match(unguardedNotice({ VERCEL_ENV: "preview" }) ?? "", /PRODUCTION_DB_HOST is not set/);
    assert.equal(unguardedNotice({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com" }), null);
    assert.equal(unguardedNotice({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: "0b48cedf9e" }), null);
    assert.equal(unguardedNotice({ VERCEL_ENV: "production" }), null);
    assert.equal(unguardedNotice({}), null);
  });
  it("assertDatabaseAllowed throws the plain message (and logs it) when refused, and returns quietly when not", () => {
    const logged: string[] = [];
    const keep = console.error;
    console.error = (...a: unknown[]) => void logged.push(a.join(" "));
    try {
      assert.throws(() => assertDatabaseAllowed({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: PROD }), /db-guard: This is not a production deployment, but DATABASE_URL points at db\.prod\.example\.com/);
      assert.equal(logged.length, 1);
      assert.ok(!logged[0].includes("hunter2"));
      assertDatabaseAllowed({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: PREV });
      assertDatabaseAllowed({});
      assert.equal(logged.length, 1);
    } finally {
      console.error = keep;
    }
  });
});

describe("DATABASE_URL itself: a production build needs it, a preview only gets a notice", () => {
  it("production without DATABASE_URL (unset, empty or blank) fails, with a plain message that names the variable and the environment to fix", () => {
    for (const env of [{ VERCEL_ENV: "production" }, { VERCEL_ENV: "production", DATABASE_URL: "" }, { VERCEL_ENV: "production", DATABASE_URL: "   " }]) {
      const v = checkDatabase(env);
      assert.equal(v.ok, false);
      assert.match(msg(v), /This is a production deployment, but DATABASE_URL is not set/);
      assert.match(msg(v), /set DATABASE_URL for the Production environment/);
    }
  });
  it("production fails without DATABASE_URL even when DIRECT_URL is set and no host list is (the check does not wait for the lists)", () => {
    assert.equal(checkDatabase({ VERCEL_ENV: "production", DIRECT_URL: PROD }).ok, false);
    assert.equal(checkDatabase({ VERCEL_ENV: "production", DIRECT_URL: PROD, PREVIEW_DB_HOST: "db.preview.example.com" }).ok, false);
  });
  it("production with DATABASE_URL set still passes, as before", () => {
    assert.equal(checkDatabase({ VERCEL_ENV: "production", DATABASE_URL: PROD }).ok, true);
    assert.equal(checkDatabase({ VERCEL_ENV: "production", DATABASE_URL: PROD, DIRECT_URL: PROD, PREVIEW_DB_HOST: "db.preview.example.com" }).ok, true);
  });
  it("a preview without DATABASE_URL is not refused (it only warns), whether or not the host list is set, and DIRECT_URL on a production host is still refused", () => {
    assert.equal(checkDatabase({ VERCEL_ENV: "preview" }).ok, true);
    assert.equal(checkDatabase({ VERCEL_ENV: "preview", DIRECT_URL: PROD }).ok, true);
    assert.equal(checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com" }).ok, true);
    assert.equal(checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DIRECT_URL: PROD }).ok, false);
  });
  it("local development and tests (no VERCEL_ENV) are untouched: no DATABASE_URL is fine", () => {
    assert.equal(checkDatabase({}).ok, true);
    assert.equal(checkDatabase({ NODE_ENV: "production" }).ok, true);
    assert.equal(checkDatabase({ VERCEL_ENV: "development" }).ok, true);
    assert.equal(missingDatabaseNotice({}), null);
    assert.equal(missingDatabaseNotice({ NODE_ENV: "production" }), null);
  });
  it("a preview build without DATABASE_URL gets a notice that says what the visitor will see; nothing else gets it", () => {
    const n = missingDatabaseNotice({ VERCEL_ENV: "preview" }) ?? "";
    assert.match(n, /DATABASE_URL is not set for this preview/);
    assert.match(n, /couldn't save/);
    assert.match(n, /Preview environment/);
    assert.equal(missingDatabaseNotice({ VERCEL_ENV: "preview", DATABASE_URL: PREV }), null);
    assert.equal(missingDatabaseNotice({ VERCEL_ENV: "preview", DATABASE_URL: "  " }) === null, false);
    assert.equal(missingDatabaseNotice({ VERCEL_ENV: "production" }), null, "production fails instead of warning");
  });
});

describe("the messages tell you to list BOTH hosts of the database", () => {
  it("the refusal of a preview on the production database says to list the pooled and the direct host in PRODUCTION_DB_HOST", () => {
    const m = msg(checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: PROD }));
    assert.match(m, /List both the pooled host and the direct host of the database in PRODUCTION_DB_HOST/);
    for (const secret of ["hunter2", "zx_user", "postgresql://"]) assert.ok(!m.includes(secret));
  });
  it("the same, for PREVIEW_DB_HOST, when production is pointed at the preview database", () => {
    const m = msg(checkDatabase({ VERCEL_ENV: "production", PREVIEW_DB_HOST: "db.preview.example.com", DATABASE_URL: PREV }));
    assert.match(m, /List both the pooled host and the direct host of the database in PREVIEW_DB_HOST/);
  });
  it("so does the build notice for a preview with no PRODUCTION_DB_HOST, and the README and .env.example", () => {
    assert.match(unguardedNotice({ VERCEL_ENV: "preview" }) ?? "", /both the pooled host and the direct host of the production database/);
    for (const f of ["README.md", ".env.example"]) {
      const text = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
      assert.match(text, /both its\s+(#\s*)?pooled host and its direct host|BOTH its\s+#\s+pooled host and its direct host/i, f);
    }
  });
});

describe("where the guard is wired in", () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

  it("the database client checks before it makes the client", () => {
    const db = read("lib/db.ts");
    assert.match(db, /assertDatabaseAllowed\(\)/);
    assert.ok(db.indexOf("assertDatabaseAllowed()") < db.indexOf("new PrismaClient({"), "the check must come before the client is made");
  });
  it("the build (vercel.json and npm run build) runs the check first, and production still migrates only when VERCEL_ENV is production", () => {
    const vercel = JSON.parse(read("vercel.json")) as { buildCommand: string };
    assert.match(vercel.buildCommand, /^tsx --tsconfig tsconfig\.json scripts\/check-db-guard\.ts && prisma generate && /);
    assert.match(vercel.buildCommand, /if \[ "\$VERCEL_ENV" = "production" \]; then prisma migrate deploy; else echo/);
    assert.match(vercel.buildCommand, /&& next build$/);
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    assert.equal(pkg.scripts.build, "tsx --tsconfig tsconfig.json scripts/check-db-guard.ts && prisma generate && next build");
  });
  it("the two variables are documented in the README and .env.example", () => {
    for (const f of ["README.md", ".env.example"]) {
      const text = read(f);
      assert.match(text, /PRODUCTION_DB_HOST/, f);
      assert.match(text, /PREVIEW_DB_HOST/, f);
    }
  });
  it("the build script ends with a failing exit code and a message without credentials, run for real against fake URLs", () => {
    const tsx = path.join(__dirname, "..", "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
    const run = (env: Record<string, string>) =>
      spawnSync(tsx, ["--tsconfig", "tsconfig.json", "scripts/check-db-guard.ts"], {
        cwd: path.join(__dirname, ".."),
        env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        shell: process.platform === "win32",
      });
    const refused = run({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: PROD });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /\[db-guard\] This is not a production deployment, but DATABASE_URL points at db\.prod\.example\.com/);
    assert.ok(!(refused.stdout + refused.stderr).includes("hunter2"));
    const fine = run({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: PREV });
    assert.equal(fine.status, 0);
    assert.match(fine.stdout, /\[db-guard\] ok/);
    const unguarded = run({ VERCEL_ENV: "preview", DATABASE_URL: PROD });
    assert.equal(unguarded.status, 0);
    assert.match(unguarded.stdout, /PRODUCTION_DB_HOST is not set/);
    // (DATABASE_URL is passed as empty rather than left out: a developer's own .env, which the script reads like Next does, must not fill it in)
    const prodNoUrl = run({ VERCEL_ENV: "production", DATABASE_URL: "" });
    assert.equal(prodNoUrl.status, 1, "a production build without DATABASE_URL fails");
    assert.match(prodNoUrl.stderr, /\[db-guard\] This is a production deployment, but DATABASE_URL is not set/);
    const previewNoUrl = run({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", DATABASE_URL: "" });
    assert.equal(previewNoUrl.status, 0, "a preview build without DATABASE_URL only warns");
    assert.match(previewNoUrl.stdout, /\[db-guard\] DATABASE_URL is not set for this preview/);
    const local = run({ DATABASE_URL: "" });
    assert.equal(local.status, 0, "local development is unchanged");
    assert.match(local.stdout, /\[db-guard\] ok/);
  });
});

/**
 * Prisma Postgres gives every database the same two host names, so two different databases can share a host. Fake values only. What tells these
 * two apart is the user name and password, which is exactly what the fingerprint is made of.
 */
const PRISMA_PROD_POOLED = "postgresql://prod_user:prod-secret-1@pooled.db.prisma.io:5432/postgres?sslmode=require";
const PRISMA_PROD_DIRECT = "postgresql://prod_user:prod-secret-1@db.prisma.io:5432/postgres?sslmode=require";
const PRISMA_PREV_POOLED = "postgresql://prev_user:prev-secret-2@pooled.db.prisma.io:5432/postgres?sslmode=require";
const PRISMA_PREV_DIRECT = "postgresql://prev_user:prev-secret-2@db.prisma.io:5432/postgres?sslmode=require";
const SECRETS = ["prod-secret-1", "prev-secret-2", "prod_user", "prev_user", "postgresql://", "sslmode", "hunter2", "zx_user"];
const fp = (url: string): string => fingerprintOfUrl(url) ?? "";

describe("the fingerprint of a database URL", () => {
  it("is 10 hex characters, the same every time, and these exact values (the PowerShell setup block computes the same ones)", () => {
    assert.equal(fingerprintOfUrl("postgresql://zx_user:hunter2@pooled.db.prisma.io:5432/postgres?sslmode=require"), "0b48cedf9e");
    assert.equal(fingerprintOfUrl("postgresql://zx_user:hunter2@db.prisma.io:5432/postgres"), "41cc58e6a1");
    assert.equal(fingerprintOfUrl("postgres://u:p%40ss%2Fword%23@DB.Example.COM./x"), "e173da5d2b");
    assert.match(fp(PROD), /^[0-9a-f]{10}$/);
    assert.equal(fp(PROD), fp(PROD));
  });
  it("tells two databases on the same host apart by user name, password or database name", () => {
    const base = "postgresql://u1:pw1@pooled.db.prisma.io/db1";
    const prints = new Set([fp(base), fp("postgresql://u2:pw1@pooled.db.prisma.io/db1"), fp("postgresql://u1:pw2@pooled.db.prisma.io/db1"), fp("postgresql://u1:pw1@pooled.db.prisma.io/db2")]);
    assert.equal(prints.size, 4);
    assert.notEqual(fp(PRISMA_PROD_POOLED), fp(PRISMA_PREV_POOLED));
    assert.notEqual(fp(PRISMA_PROD_DIRECT), fp(PRISMA_PREV_DIRECT));
  });
  it("gives the pooled and the direct URL of one database different fingerprints (the host is part of it)", () => {
    assert.notEqual(fp(PRISMA_PROD_POOLED), fp(PRISMA_PROD_DIRECT));
  });
  it("ignores what does not identify the database: port, query parameters, the case of the host, a percent-encoded character", () => {
    assert.equal(fp("postgresql://u:p@DB.example.com:5432/x?sslmode=require&pgbouncer=true"), fp("postgres://u:p@db.example.com:6543/x?schema=public"));
    assert.equal(fp("postgresql://u:p%40q@db.example.com/x"), fp("postgresql://u:p@q@db.example.com/x"));
  });
  it("answers null for a URL that cannot be read, without guessing", () => {
    assert.equal(fingerprintOfUrl("not a url"), null);
    assert.equal(fingerprintOfUrl(""), null);
    assert.equal(fingerprintOfUrl("postgresql://u:pa/ss@db.example.com/x"), null);
  });
  it("reads a list of fingerprints: commas, spaces, upper case; counts what is not one", () => {
    assert.deepEqual(fingerprintsOfList(" 0B48CEDF9E , 41cc58e6a1;e173da5d2b"), { prints: ["0b48cedf9e", "41cc58e6a1", "e173da5d2b"], bad: 0 });
    assert.deepEqual(fingerprintsOfList(undefined), { prints: [], bad: 0 });
    assert.deepEqual(fingerprintsOfList("  "), { prints: [], bad: 0 });
    assert.deepEqual(fingerprintsOfList("0b48cedf9e, nothex1234, short, db.example.com"), { prints: ["0b48cedf9e"], bad: 3 });
  });
  it("is the build-log line, with the fingerprints of both variables and nothing else", () => {
    assert.equal(fingerprintLine({ DATABASE_URL: "postgresql://zx_user:hunter2@pooled.db.prisma.io:5432/postgres?sslmode=require", DIRECT_URL: "postgresql://zx_user:hunter2@db.prisma.io:5432/postgres" }), "Database fingerprint (DATABASE_URL): 0b48cedf9e; (DIRECT_URL): 41cc58e6a1");
    assert.equal(fingerprintLine({}), "Database fingerprint (DATABASE_URL): not set; (DIRECT_URL): not set");
    assert.equal(fingerprintLine({ DATABASE_URL: "  ", DIRECT_URL: "garbage" }), "Database fingerprint (DATABASE_URL): not set; (DIRECT_URL): unreadable");
    for (const secret of SECRETS) assert.ok(!fingerprintLine({ DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PROD_DIRECT }).includes(secret), `the line must not contain ${secret}`);
  });
  it("warns when a URL has no user name or password, so that its fingerprint is weak", () => {
    assert.deepEqual(fingerprintNotes({ DATABASE_URL: PROD, DIRECT_URL: PROD }), []);
    assert.deepEqual(fingerprintNotes({}), []);
    const notes = fingerprintNotes({ DATABASE_URL: "prisma+postgres://accelerate.example.net/?api_key=hunter2", DIRECT_URL: PROD });
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^DATABASE_URL has no user name or password/);
    assert.ok(!notes[0].includes("hunter2"));
  });
});

describe("two databases that share a host (Prisma Postgres)", () => {
  const sharedHosts = "pooled.db.prisma.io,db.prisma.io";

  it("the host list alone cannot tell the preview database from production, which is why a fingerprint is needed", () => {
    // the production host list refuses a preview that is on the (correct) preview database too: same hosts
    assert.equal(checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_HOST: sharedHosts, DATABASE_URL: PRISMA_PREV_POOLED }).ok, false);
  });
  it("a preview on its own database passes the fingerprint check even though the hosts are the same as production's", () => {
    const env = { VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: `${fp(PRISMA_PROD_POOLED)},${fp(PRISMA_PROD_DIRECT)}`, DATABASE_URL: PRISMA_PREV_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT };
    assert.deepEqual(checkDatabase(env), { ok: true });
  });
  it("a preview on the production database is refused by fingerprint, for DATABASE_URL and for DIRECT_URL, naming only the variable and the fingerprint", () => {
    const list = `${fp(PRISMA_PROD_POOLED)},${fp(PRISMA_PROD_DIRECT)}`;
    const a = checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT });
    assert.equal(a.ok, false);
    assert.match(msg(a), new RegExp(`not a production deployment, but DATABASE_URL has fingerprint ${fp(PRISMA_PROD_POOLED)}, which PRODUCTION_DB_FINGERPRINT lists as the production database`));
    const b = checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PREV_POOLED, DIRECT_URL: PRISMA_PROD_DIRECT });
    assert.equal(b.ok, false);
    assert.match(msg(b), new RegExp(`DIRECT_URL has fingerprint ${fp(PRISMA_PROD_DIRECT)}, which PRODUCTION_DB_FINGERPRINT`));
    for (const v of [a, b]) {
      for (const secret of SECRETS) assert.ok(!msg(v).includes(secret), `the message must not contain ${secret}`);
      assert.ok(!msg(v).includes("prisma.io"), "the message names the variable and the fingerprint, not the host");
    }
  });
  it("production on the preview database is refused by PREVIEW_DB_FINGERPRINT; production on its own database passes", () => {
    const list = `${fp(PRISMA_PREV_POOLED)},${fp(PRISMA_PREV_DIRECT)}`;
    const refused = checkDatabase({ VERCEL_ENV: "production", PREVIEW_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT });
    assert.equal(refused.ok, false);
    assert.match(msg(refused), new RegExp(`This is a production deployment, but DIRECT_URL has fingerprint ${fp(PRISMA_PREV_DIRECT)}, which PREVIEW_DB_FINGERPRINT lists as the preview database`));
    for (const secret of SECRETS) assert.ok(!msg(refused).includes(secret));
    assert.deepEqual(checkDatabase({ VERCEL_ENV: "production", PREVIEW_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PROD_DIRECT }), { ok: true });
  });
  it("each side uses its own variable: PRODUCTION_DB_FINGERPRINT does nothing on production, PREVIEW_DB_FINGERPRINT nothing on a preview", () => {
    assert.deepEqual(checkDatabase({ VERCEL_ENV: "production", PRODUCTION_DB_FINGERPRINT: fp(PRISMA_PROD_POOLED), DATABASE_URL: PRISMA_PROD_POOLED }), { ok: true });
    assert.deepEqual(checkDatabase({ VERCEL_ENV: "preview", PREVIEW_DB_FINGERPRINT: fp(PRISMA_PREV_POOLED), DATABASE_URL: PRISMA_PREV_POOLED }), { ok: true });
  });
  it("is refused for development and for no VERCEL_ENV at all, like the host check", () => {
    const list = fp(PRISMA_PROD_POOLED);
    assert.equal(checkDatabase({ VERCEL_ENV: "development", PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PROD_POOLED }).ok, false);
    assert.equal(checkDatabase({ PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PROD_POOLED }).ok, false);
    assert.deepEqual(checkDatabase({ PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PREV_POOLED }), { ok: true });
  });
  it("the host variables keep working next to the fingerprints: a host hit is still refused, and either one alone is enough", () => {
    const both = { VERCEL_ENV: "preview", PRODUCTION_DB_HOST: "db.prod.example.com", PRODUCTION_DB_FINGERPRINT: fp(PRISMA_PROD_POOLED) };
    assert.equal(checkDatabase({ ...both, DATABASE_URL: PROD }).ok, false); // host hit
    assert.equal(checkDatabase({ ...both, DATABASE_URL: PRISMA_PROD_POOLED }).ok, false); // fingerprint hit
    assert.deepEqual(checkDatabase({ ...both, DATABASE_URL: PRISMA_PREV_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT }), { ok: true });
  });
  it("does nothing when no fingerprint is set (empty, spaces or missing): the setup before behaves as it did", () => {
    for (const value of [undefined, "", "   "]) assert.deepEqual(checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: value, DATABASE_URL: PRISMA_PROD_POOLED }), { ok: true });
  });
  it("is refused when the fingerprint list itself is wrong (a pasted URL, a typo), without printing it", () => {
    const v = checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: PRISMA_PROD_POOLED, DATABASE_URL: PRISMA_PREV_POOLED });
    assert.equal(v.ok, false);
    assert.match(msg(v), /PRODUCTION_DB_FINGERPRINT has 1 entry that is not a fingerprint/);
    for (const secret of SECRETS) assert.ok(!msg(v).includes(secret));
  });
  it("is refused when a URL cannot be read, so it cannot be fingerprinted, without printing any of it", () => {
    const v = checkDatabase({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: fp(PRISMA_PROD_POOLED), DATABASE_URL: "postgresql://u:pa/ss@db.prisma.io/x" });
    assert.equal(v.ok, false);
    assert.match(msg(v), /DATABASE_URL is set, but no host name could be read from it/);
    assert.ok(!msg(v).includes("pa/ss"));
  });
  it("assertDatabaseAllowed (the first database use) throws on a fingerprint hit and logs only the plain message", () => {
    const logged: string[] = [];
    const keep = console.error;
    console.error = (...a: unknown[]) => void logged.push(a.join(" "));
    try {
      const env = { VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: fp(PRISMA_PROD_POOLED), DATABASE_URL: PRISMA_PROD_POOLED };
      assert.throws(() => assertDatabaseAllowed(env), new RegExp(`db-guard: This is not a production deployment, but DATABASE_URL has fingerprint ${fp(PRISMA_PROD_POOLED)}`));
      assert.equal(logged.length, 1);
      for (const secret of SECRETS) assert.ok(!logged[0].includes(secret));
      assertDatabaseAllowed({ ...env, DATABASE_URL: PRISMA_PREV_POOLED });
      assert.equal(logged.length, 1);
    } finally {
      console.error = keep;
    }
  });
});

describe("the build step prints the fingerprint line and enforces the fingerprints, run for real against fake URLs", () => {
  const tsx = path.join(__dirname, "..", "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
  const run = (env: Record<string, string>) =>
    spawnSync(tsx, ["--tsconfig", "tsconfig.json", "scripts/check-db-guard.ts"], {
      cwd: path.join(__dirname, ".."),
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
      shell: process.platform === "win32",
    });
  const line = (a: string, b: string) => `Database fingerprint (DATABASE_URL): ${fp(a)}; (DIRECT_URL): ${fp(b)}`;

  it("prints one line with both fingerprints on a Production build, and on a preview build, whatever else is set", () => {
    const prod = run({ VERCEL_ENV: "production", DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PROD_DIRECT });
    assert.equal(prod.status, 0);
    assert.ok(prod.stdout.split(/\r?\n/).includes(line(PRISMA_PROD_POOLED, PRISMA_PROD_DIRECT)), prod.stdout);
    assert.equal(prod.stdout.split(/\r?\n/).filter((l) => l.startsWith("Database fingerprint")).length, 1);
    const preview = run({ VERCEL_ENV: "preview", DATABASE_URL: PRISMA_PREV_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT });
    assert.equal(preview.status, 0);
    assert.ok(preview.stdout.split(/\r?\n/).includes(line(PRISMA_PREV_POOLED, PRISMA_PREV_DIRECT)), preview.stdout);
    for (const r of [prod, preview]) for (const secret of SECRETS) assert.ok(!(r.stdout + r.stderr).includes(secret), `the build log must not contain ${secret}`);
  });
  it("a preview on the production database (same hosts as the preview database) fails the build; on its own database it builds", () => {
    const list = `${fp(PRISMA_PROD_POOLED)},${fp(PRISMA_PROD_DIRECT)}`;
    const refused = run({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PROD_DIRECT });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, new RegExp(`\\[db-guard\\] This is not a production deployment, but DATABASE_URL has fingerprint ${fp(PRISMA_PROD_POOLED)}, which PRODUCTION_DB_FINGERPRINT lists as the production database`));
    assert.ok(refused.stdout.includes(line(PRISMA_PROD_POOLED, PRISMA_PROD_DIRECT)), "the line is printed even when the build is refused");
    for (const secret of SECRETS) assert.ok(!(refused.stdout + refused.stderr).includes(secret));
    const fine = run({ VERCEL_ENV: "preview", PRODUCTION_DB_FINGERPRINT: list, DATABASE_URL: PRISMA_PREV_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT });
    assert.equal(fine.status, 0);
    assert.match(fine.stdout, /\[db-guard\] ok/);
  });
  it("production on the preview database fails the build", () => {
    const refused = run({ VERCEL_ENV: "production", PREVIEW_DB_FINGERPRINT: `${fp(PRISMA_PREV_POOLED)},${fp(PRISMA_PREV_DIRECT)}`, DATABASE_URL: PRISMA_PROD_POOLED, DIRECT_URL: PRISMA_PREV_DIRECT });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, new RegExp(`This is a production deployment, but DIRECT_URL has fingerprint ${fp(PRISMA_PREV_DIRECT)}, which PREVIEW_DB_FINGERPRINT`));
  });
  it("a preview with neither variable set still only gets the one-line notice", () => {
    const r = run({ VERCEL_ENV: "preview", DATABASE_URL: PRISMA_PROD_POOLED });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /PRODUCTION_DB_HOST is not set \(and neither is PRODUCTION_DB_FINGERPRINT\)/);
  });
});

describe("the fingerprint variables are documented", () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  it("README and .env.example name both variables and the build-log line", () => {
    for (const f of ["README.md", ".env.example"]) {
      const text = read(f);
      assert.match(text, /PRODUCTION_DB_FINGERPRINT/, f);
      assert.match(text, /PREVIEW_DB_FINGERPRINT/, f);
    }
    assert.match(read("README.md"), /Database fingerprint \(DATABASE_URL\)/);
  });
});
