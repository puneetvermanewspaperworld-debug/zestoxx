import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma } from "./testing/fake-prisma";

/**
 * How the account id is found (resolveGuest), tested on its own, with no routes and no database: the id comes from the zx_guest cookie
 * and from nothing else, there is no default or fallback id, and a request with no usable cookie is a new account or no account, never
 * an existing one. (The routes on top of it are tested in lib/guest.test.ts, and in e2e/account-isolation.spec.ts in a browser.)
 */
const fake = createFakePrisma();
(globalThis as unknown as { prisma: unknown }).prisma = fake.db;

let guest: typeof import("./guest");
before(async () => {
  guest = await import("./guest");
});
beforeEach(() => {
  for (const t of Object.keys(fake.tables)) fake.tables[t].length = 0;
});

const ask = (headers: Record<string, string> = {}, url = "https://zestoxx.test/api/portfolio") => new Request(url, { headers });
const cookieOf = (token: string) => ({ cookie: `zx_guest=${token}` });

describe("the account id comes from the cookie, and from nothing else", () => {
  it("no cookie: with create off there is no account at all, and nothing is written", async () => {
    const r = await guest.resolveGuest(ask(), { create: false });
    assert.deepEqual(r, { ok: false, reason: "no_guest" });
    assert.equal(fake.tables.user.length + fake.tables.guestCreation.length, 0);
  });

  it("no cookie: with create on it is a NEW account with the standard cash, never one that exists", async () => {
    const first = await guest.resolveGuest(ask({ "x-forwarded-for": "198.51.100.1" }));
    const second = await guest.resolveGuest(ask({ "x-forwarded-for": "198.51.100.1" }));
    assert.ok(first.ok && second.ok);
    if (!first.ok || !second.ok) return;
    assert.notEqual(first.user.id, second.user.id);
    assert.notEqual(first.setToken, second.setToken);
    assert.equal(first.user.cash, guest.STARTING_CASH);
    assert.equal(second.user.cash, guest.STARTING_CASH);
    assert.equal(first.user.kind, "guest");
  });

  it("a valid cookie is that guest, again and again, with no new account", async () => {
    const made = await guest.resolveGuest(ask({ "x-forwarded-for": "198.51.100.1" }));
    assert.ok(made.ok && made.setToken);
    if (!made.ok || !made.setToken) return;
    for (let i = 0; i < 3; i++) {
      const again = await guest.resolveGuest(ask(cookieOf(made.setToken)), { create: false });
      assert.ok(again.ok);
      if (again.ok) assert.equal(again.user.id, made.user.id);
    }
    assert.equal(fake.tables.user.length, 1);
  });

  it("an id named anywhere else in the request (a header, the query, another cookie) is ignored", async () => {
    const a = await guest.resolveGuest(ask({ "x-forwarded-for": "198.51.100.1" }));
    assert.ok(a.ok);
    if (!a.ok) return;
    const tries = [
      ask({ "x-user-id": a.user.id }),
      ask({ "x-guest-id": a.user.id, authorization: `Bearer ${a.user.id}` }),
      ask({ cookie: `userId=${a.user.id}; guest=${a.user.id}; zx_user=${a.user.id}` }),
      ask({}, `https://zestoxx.test/api/portfolio?userId=${a.user.id}&id=${a.user.id}&email=${a.user.email}`),
    ];
    for (const req of tries) assert.deepEqual(await guest.resolveGuest(req, { create: false }), { ok: false, reason: "no_guest" });
  });

  it("a token we did not issue is nobody: wrong shape, one character changed, the right shape but unknown, the hash instead of the token", async () => {
    const a = await guest.resolveGuest(ask({ "x-forwarded-for": "198.51.100.1" }));
    assert.ok(a.ok && a.setToken);
    if (!a.ok || !a.setToken) return;
    const t = a.setToken;
    const changed = t.slice(0, -1) + (t.endsWith("A") ? "B" : "A");
    const hash = guest.hashToken(t);
    const unknown = guest.newToken();
    for (const bad of ["", " ", "undefined", "null", "0", "demo", changed, unknown, hash, t.slice(1), t + "x", t.toLowerCase() === t ? t.toUpperCase() : t.toLowerCase()]) {
      const r = await guest.resolveGuest(ask(cookieOf(bad)), { create: false });
      if (bad === t) continue;
      assert.deepEqual(r, { ok: false, reason: "no_guest" }, `cookie ${JSON.stringify(bad.slice(0, 12))}`);
    }
  });

  it("the cookie is looked up by its hash, and the shared demo user is never reachable by any cookie or by having none", async () => {
    fake.tables.user.push({ id: "demo1", email: guest.DEMO_USER_EMAIL, kind: "member", tokenHash: null, cash: 123_456, claimedAt: null });
    const none = await guest.resolveGuest(ask(), { create: false });
    assert.deepEqual(none, { ok: false, reason: "no_guest" });
    const made = await guest.resolveGuest(ask({ "x-forwarded-for": "198.51.100.1" }));
    assert.ok(made.ok);
    if (made.ok) {
      assert.notEqual(made.user.id, "demo1");
      assert.equal(made.user.cash, guest.STARTING_CASH);
    }
    for (const c of [{ cookie: "zx_guest=demo1" }, { cookie: `zx_guest=${guest.hashToken("x")}` }]) {
      assert.deepEqual(await guest.resolveGuest(ask(c), { create: false }), { ok: false, reason: "no_guest" });
    }
  });

  it("cookieToken reads only a token shaped like ours, from among other cookies, and nothing from an empty or missing header", () => {
    const t = guest.newToken();
    assert.equal(guest.cookieToken(ask({ cookie: `a=1; zx_guest=${t}; b=2` })), t);
    assert.equal(guest.cookieToken(ask()), null);
    assert.equal(guest.cookieToken(ask({ cookie: "" })), null);
    assert.equal(guest.cookieToken(ask({ cookie: `zx_guestx=${t}` })), null);
    assert.equal(guest.cookieToken(ask({ cookie: `zx_guest=${t}extra` })), null);
  });
});
