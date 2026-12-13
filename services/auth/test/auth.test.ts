import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { createHandler } from "../src/app.ts";
import { ACCESS_COOKIE, authRoutes, CONSENT_VERSION, REFRESH_COOKIE } from "../src/auth.ts";
import { MailError, type Mailer } from "../src/mailer.ts";
import { MemoryStore } from "../src/store.ts";
import { SigningKey, verifyAccessToken } from "../src/tokens.ts";

class FakeMailer implements Mailer {
  sent: { to: string; code: string }[] = [];
  fail = false;
  async sendLoginCode(to: string, code: string): Promise<void> {
    if (this.fail) throw new MailError("MessageRejected");
    this.sent.push({ to, code });
  }
  lastCode(): string {
    const last = this.sent.at(-1);
    assert.ok(last, "expected a sent code");
    return last.code;
  }
}

const key = SigningKey.generate();
let store: MemoryStore;
let mailer: FakeMailer;
let clock: Date;
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    // Routes are rebuilt per test so every test gets a fresh store and clock.
    createHandler({
      service: "auth-service",
      version: "test",
      log: () => {},
      routes: authRoutes({
        store,
        mailer,
        key,
        pepper: "test-pepper",
        cookieSecure: true,
        demoLogin: true,
        now: () => clock,
      }),
    })(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  store = new MemoryStore();
  mailer = new FakeMailer();
  clock = new Date("2026-12-14T10:00:00Z");
});

/** A tiny cookie jar, like a browser for one site. */
class Browser {
  cookies = new Map<string, string>();

  async call(method: string, path: string, body?: unknown, ip = "203.0.113.7") {
    const headers: Record<string, string> = { "x-forwarded-for": ip };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.cookies.size > 0) {
      headers.cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    }
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [name, value] = (pair ?? "").split("=") as [string, string];
      if (/Max-Age=0/.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json, setCookies: res.headers.getSetCookie() };
  }

  async signIn(email = "dana@example.com") {
    assert.equal((await this.call("POST", "/code", { email })).status, 200);
    const verified = await this.call("POST", "/verify", { email, code: mailer.lastCode() });
    assert.equal(verified.status, 200);
    return verified;
  }
}

test("requesting a code emails a 6-digit code to the normalized address", async () => {
  const browser = new Browser();
  const res = await browser.call("POST", "/code", { email: "  Dana@Example.COM " });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { sent: true, expiresInMinutes: 10 });
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0]?.to, "dana@example.com");
  assert.match(mailer.lastCode(), /^\d{6}$/);
  // Only a keyed hash of the code is stored.
  assert.notEqual(store.codes[0]?.codeHash, mailer.lastCode());
});

test("an invalid address or a non-JSON body is refused", async () => {
  const browser = new Browser();
  assert.equal((await browser.call("POST", "/code", { email: "not-an-email" })).json.error, "invalid_email");
  assert.equal((await browser.call("POST", "/code", {})).json.error, "email_required");
  const form = await fetch(`${base}/code`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "email=a@b.co",
  });
  assert.equal(form.status, 415);
});

test("the right code signs in: secure cookies, a valid token, and consent still required", async () => {
  const browser = new Browser();
  const res = await browser.signIn();
  assert.deepEqual(res.json, {
    user: { email: "dana@example.com", isDemo: false, consentRequired: true },
  });
  const access = res.setCookies.find((line) => line.startsWith(`${ACCESS_COOKIE}=`)) ?? "";
  assert.match(access, /HttpOnly/);
  assert.match(access, /SameSite=Strict/);
  assert.match(access, /Secure/);
  assert.match(access, /Path=\/api;/);
  const refresh = res.setCookies.find((line) => line.startsWith(`${REFRESH_COOKIE}=`)) ?? "";
  assert.match(refresh, /Path=\/api\/auth;/);

  const token = browser.cookies.get(ACCESS_COOKIE) ?? "";
  const claims = verifyAccessToken(token, key.publicKey, Math.floor(clock.getTime() / 1000));
  assert.ok(claims);
  assert.equal(claims.exp - claims.iat, 15 * 60);

  const me = await browser.call("GET", "/me");
  assert.equal(me.status, 200);
  assert.equal((me.json.user as { email: string }).email, "dana@example.com");
});

test("a code works once", async () => {
  const browser = new Browser();
  await browser.call("POST", "/code", { email: "dana@example.com" });
  const code = mailer.lastCode();
  assert.equal((await browser.call("POST", "/verify", { email: "dana@example.com", code })).status, 200);
  const again = await new Browser().call("POST", "/verify", { email: "dana@example.com", code });
  assert.equal(again.json.error, "code_expired");
});

test("a code expires after 10 minutes", async () => {
  const browser = new Browser();
  await browser.call("POST", "/code", { email: "dana@example.com" });
  clock = new Date(clock.getTime() + 10 * 60_000 + 1);
  const res = await browser.call("POST", "/verify", { email: "dana@example.com", code: mailer.lastCode() });
  assert.equal(res.status, 400);
  assert.equal(res.json.error, "code_expired");
});

test("five wrong codes burn the code, even if the right one comes next", async () => {
  const browser = new Browser();
  await browser.call("POST", "/code", { email: "dana@example.com" });
  const right = mailer.lastCode();
  const wrong = right === "000000" ? "111111" : "000000";
  for (let left = 4; left >= 1; left--) {
    const res = await browser.call("POST", "/verify", { email: "dana@example.com", code: wrong });
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, { error: "wrong_code", attemptsLeft: left });
  }
  const fifth = await browser.call("POST", "/verify", { email: "dana@example.com", code: wrong });
  assert.equal(fifth.status, 429);
  const late = await browser.call("POST", "/verify", { email: "dana@example.com", code: right });
  assert.equal(late.json.error, "code_expired");
  assert.equal(browser.cookies.size, 0);
});

test("a new code replaces the previous one", async () => {
  const browser = new Browser();
  await browser.call("POST", "/code", { email: "dana@example.com" });
  const first = mailer.lastCode();
  await browser.call("POST", "/code", { email: "dana@example.com" });
  const second = mailer.lastCode();
  if (first !== second) {
    const old = await browser.call("POST", "/verify", { email: "dana@example.com", code: first });
    assert.equal(old.status, 400);
  }
  assert.equal(
    (await browser.call("POST", "/verify", { email: "dana@example.com", code: second })).status,
    200,
  );
});

test("an address gets at most 3 codes per 15 minutes", async () => {
  const browser = new Browser();
  for (let i = 0; i < 3; i++) {
    assert.equal((await browser.call("POST", "/code", { email: "dana@example.com" })).status, 200);
  }
  const fourth = await browser.call("POST", "/code", { email: "dana@example.com" });
  assert.equal(fourth.status, 429);
  clock = new Date(clock.getTime() + 15 * 60_000 + 1);
  assert.equal((await browser.call("POST", "/code", { email: "dana@example.com" })).status, 200);
});

test("one client address gets at most 20 codes per hour", async () => {
  const browser = new Browser();
  for (let i = 0; i < 20; i++) {
    const res = await browser.call("POST", "/code", { email: `user${i}@example.com` });
    assert.equal(res.status, 200);
  }
  assert.equal((await browser.call("POST", "/code", { email: "x@example.com" })).status, 429);
  const other = await browser.call("POST", "/code", { email: "x@example.com" }, "198.51.100.9");
  assert.equal(other.status, 200);
  // Addresses are stored hashed only.
  assert.ok(store.codes.every((code) => !code.ipHash.includes("203.0.113.7")));
});

test("a mail failure is reported, not hidden", async () => {
  mailer.fail = true;
  const res = await new Browser().call("POST", "/code", { email: "dana@example.com" });
  assert.equal(res.status, 502);
  assert.equal(res.json.error, "mail_failed");
});

test("without a valid access token, protected calls answer 401", async () => {
  const anonymous = new Browser();
  assert.equal((await anonymous.call("GET", "/me")).status, 401);
  anonymous.cookies.set(ACCESS_COOKIE, "forged.token.value");
  assert.equal((await anonymous.call("GET", "/me")).status, 401);

  // A token signed by another key is refused too.
  const other = SigningKey.generate();
  const iat = Math.floor(clock.getTime() / 1000);
  anonymous.cookies.set(
    ACCESS_COOKIE,
    other.sign({ sub: "x", sid: "y", iat, exp: iat + 900, iss: "labtrack-auth", aud: "labtrack" }),
  );
  assert.equal((await anonymous.call("GET", "/me")).status, 401);
});

test("an expired access token is renewed with the refresh cookie, which rotates", async () => {
  const browser = new Browser();
  await browser.signIn();
  const firstRefresh = browser.cookies.get(REFRESH_COOKIE);
  clock = new Date(clock.getTime() + 16 * 60_000);
  assert.equal((await browser.call("GET", "/me")).status, 401);
  const refreshed = await browser.call("POST", "/refresh");
  assert.equal(refreshed.status, 200);
  assert.notEqual(browser.cookies.get(REFRESH_COOKIE), firstRefresh);
  assert.equal((await browser.call("GET", "/me")).status, 200);

  // The old refresh token no longer works, and does not clear the newer cookies.
  const stale = new Browser();
  stale.cookies.set(REFRESH_COOKIE, firstRefresh ?? "");
  const res = await stale.call("POST", "/refresh");
  assert.equal(res.status, 401);
  assert.equal(res.setCookies.length, 0);
});

test("sessions end after 30 days", async () => {
  const browser = new Browser();
  await browser.signIn();
  clock = new Date(clock.getTime() + 30 * 24 * 60 * 60_000 + 1000);
  const res = await browser.call("POST", "/refresh");
  assert.equal(res.status, 401);
  assert.equal(browser.cookies.size, 0);
});

test("consent needs both the age and the terms boxes", async () => {
  const browser = new Browser();
  await browser.signIn();
  assert.equal((await browser.call("POST", "/consent", { adult: true })).status, 400);
  const res = await browser.call("POST", "/consent", { adult: true, accept: true });
  assert.equal(res.status, 200);
  assert.equal((res.json.user as { consentRequired: boolean }).consentRequired, false);
  assert.equal([...store.users.values()][0]?.consentVersion, CONSENT_VERSION);
});

test("logout ends this session only", async () => {
  const laptop = new Browser();
  const phone = new Browser();
  await laptop.signIn();
  await phone.signIn();
  const out = await laptop.call("POST", "/logout");
  assert.equal(out.status, 200);
  assert.equal(laptop.cookies.size, 0);
  assert.equal((await phone.call("GET", "/me")).status, 200);
});

test("logout everywhere ends every session at once, even with a live access token", async () => {
  const laptop = new Browser();
  const phone = new Browser();
  await laptop.signIn();
  await phone.signIn();
  assert.equal((await laptop.call("POST", "/logout-all", {})).status, 200);
  assert.equal((await phone.call("GET", "/me")).status, 401);
  assert.equal((await phone.call("POST", "/refresh")).status, 401);
});

test("deleting the account needs confirmation, removes the user and signs out", async () => {
  const browser = new Browser();
  await browser.signIn();
  assert.equal((await browser.call("DELETE", "/account", {})).status, 400);
  const res = await browser.call("DELETE", "/account", { confirm: true });
  assert.equal(res.status, 200);
  assert.equal(store.users.size, 0);
  assert.equal(store.sessions.size, 0);
  assert.equal(browser.cookies.size, 0);
});

test("the demo login signs in without email, and the demo account cannot be deleted", async () => {
  const browser = new Browser();
  const res = await browser.call("POST", "/demo", {});
  assert.equal(res.status, 200);
  assert.equal((res.json.user as { isDemo: boolean }).isDemo, true);
  assert.equal(mailer.sent.length, 0);
  assert.equal((await browser.call("DELETE", "/account", { confirm: true })).json.error, "demo_account");
});

test("the public key is published for other services", async () => {
  const res = await new Browser().call("GET", "/jwks");
  const jwk = (res.json.keys as Record<string, unknown>[])[0];
  assert.equal(jwk?.kid, key.kid);
  assert.equal(jwk?.kty, "RSA");
  assert.equal(jwk?.d, undefined, "the private part must never be published");
});

test("a wrong method on a known path answers 405", async () => {
  const res = await fetch(`${base}/me`, { method: "POST" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET");
});
