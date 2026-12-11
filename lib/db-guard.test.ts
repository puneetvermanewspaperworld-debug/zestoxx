import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { assertDatabaseAllowed, checkDatabase, hostsOfList, hostsOfUrl, unguardedNotice } from "./db-guard";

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
  });
});
