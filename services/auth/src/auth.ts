import { randomUUID } from "node:crypto";
import { HttpError, type Reply, type RequestContext, type Route, readJson } from "./app.ts";
import { CODE_TTL_MINUTES, MailError, type Mailer } from "./mailer.ts";
import type { Store, User } from "./store.ts";
import {
  AUDIENCE,
  hashCode,
  hashIp,
  ISSUER,
  newLoginCode,
  randomToken,
  type SigningKey,
  safeEqual,
  sha256,
  verifyAccessToken,
} from "./tokens.ts";

export const CONSENT_VERSION = "2026-12";
export const ACCESS_COOKIE = "lt_at";
export const REFRESH_COOKIE = "lt_rt";

const MINUTE = 60_000;
const ACCESS_TTL_SECONDS = 15 * 60;
const SESSION_TTL_MS = 30 * 24 * 60 * MINUTE;
const MAX_ATTEMPTS = 5;
const CODES_PER_EMAIL = { count: 3, windowMs: 15 * MINUTE };
const CODES_PER_IP = { count: 20, windowMs: 60 * MINUTE };
const DEMO_EMAIL = "demo@labtrack.demo";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AuthOptions {
  store: Store;
  mailer: Mailer;
  key: SigningKey;
  /** Secret mixed into stored code and address hashes. */
  pepper: string;
  /** False only for local plain-HTTP runs. */
  cookieSecure: boolean;
  demoLogin: boolean;
  now?: () => Date;
  newId?: () => string;
}

export function authRoutes(options: AuthOptions): Route[] {
  const { store, mailer, key, pepper } = options;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? randomUUID;

  const cookie = (name: string, value: string, path: string, maxAgeSeconds: number) =>
    [
      `${name}=${encodeURIComponent(value)}`,
      `Path=${path}`,
      `Max-Age=${maxAgeSeconds}`,
      "HttpOnly",
      "SameSite=Strict",
      ...(options.cookieSecure ? ["Secure"] : []),
    ].join("; ");

  const clearCookies = () => [
    cookie(ACCESS_COOKIE, "", "/api", 0),
    cookie(REFRESH_COOKIE, "", "/api/auth", 0),
  ];

  const accessCookie = (user: User, sessionId: string, at: Date) => {
    const iat = Math.floor(at.getTime() / 1000);
    const token = key.sign({
      sub: user.id,
      sid: sessionId,
      iat,
      exp: iat + ACCESS_TTL_SECONDS,
      iss: ISSUER,
      aud: AUDIENCE,
    });
    return cookie(ACCESS_COOKIE, token, "/api", ACCESS_TTL_SECONDS);
  };

  async function startSession(user: User): Promise<Reply> {
    const at = now();
    const sessionId = newId();
    const secret = randomToken();
    const expiresAt = new Date(at.getTime() + SESSION_TTL_MS);
    await store.createSession({
      id: sessionId,
      userId: user.id,
      refreshHash: sha256(secret),
      createdAt: at,
      expiresAt,
      revokedAt: null,
    });
    return {
      status: 200,
      body: { user: publicUser(user) },
      cookies: [
        accessCookie(user, sessionId, at),
        cookie(REFRESH_COOKIE, `${sessionId}.${secret}`, "/api/auth", SESSION_TTL_MS / 1000),
      ],
    };
  }

  /** The signed-in user, from the access cookie, with the session still live. */
  async function requireUser(ctx: RequestContext): Promise<{ user: User; sessionId: string }> {
    const token = ctx.cookies[ACCESS_COOKIE];
    const at = now();
    const claims = token
      ? verifyAccessToken(token, key.publicKey, Math.floor(at.getTime() / 1000))
      : null;
    if (!claims) throw new HttpError(401, "unauthenticated");
    const session = await store.getSession(claims.sid);
    if (!session || session.revokedAt || session.expiresAt <= at) {
      throw new HttpError(401, "unauthenticated");
    }
    const user = await store.getUser(claims.sub);
    if (!user) throw new HttpError(401, "unauthenticated");
    return { user, sessionId: session.id };
  }

  const requestCode: Route["handler"] = async (ctx) => {
    const body = await readJson(ctx.req);
    const email = normalizeEmail(field(body, "email"));
    const at = now();
    const ipHash = hashIp(pepper, ctx.ip);

    await store.purge(at);
    const sinceEmail = new Date(at.getTime() - CODES_PER_EMAIL.windowMs);
    const sinceIp = new Date(at.getTime() - CODES_PER_IP.windowMs);
    if (
      (await store.countCodesForEmail(email, sinceEmail)) >= CODES_PER_EMAIL.count ||
      (await store.countCodesForIp(ipHash, sinceIp)) >= CODES_PER_IP.count
    ) {
      throw new HttpError(429, "too_many_requests");
    }

    const code = newLoginCode();
    await store.insertCode({
      id: newId(),
      email,
      codeHash: hashCode(pepper, email, code),
      ipHash,
      createdAt: at,
      expiresAt: new Date(at.getTime() + CODE_TTL_MINUTES * MINUTE),
      attempts: 0,
      usedAt: null,
    });

    try {
      await mailer.sendLoginCode(email, code);
    } catch (error) {
      if (!(error instanceof MailError)) throw error;
      ctx.log({
        time: at.toISOString(),
        level: "warn",
        service: "auth-service",
        requestId: ctx.requestId,
        msg: "login email not sent",
        reason: error.message,
      });
      throw new HttpError(502, "mail_failed");
    }
    return { status: 200, body: { sent: true, expiresInMinutes: CODE_TTL_MINUTES } };
  };

  const verifyCode: Route["handler"] = async (ctx) => {
    const body = await readJson(ctx.req);
    const email = normalizeEmail(field(body, "email"));
    const code = field(body, "code").trim();
    if (!/^\d{6}$/.test(code)) throw new HttpError(400, "invalid_code");

    const at = now();
    const active = await store.latestActiveCode(email, at);
    if (!active) throw new HttpError(400, "code_expired");
    if (active.attempts >= MAX_ATTEMPTS) throw new HttpError(429, "too_many_attempts");

    if (!safeEqual(active.codeHash, hashCode(pepper, email, code))) {
      const attempts = await store.addAttempt(active.id);
      if (attempts >= MAX_ATTEMPTS) {
        await store.markCodeUsed(active.id, at);
        throw new HttpError(429, "too_many_attempts");
      }
      return {
        status: 400,
        body: { error: "wrong_code", attemptsLeft: MAX_ATTEMPTS - attempts },
      };
    }

    await store.markCodeUsed(active.id, at);
    const user = await store.findOrCreateUser(email, false, newId(), at);
    return startSession(user);
  };

  const refresh: Route["handler"] = async (ctx) => {
    const presented = ctx.cookies[REFRESH_COOKIE] ?? "";
    const [sessionId, secret] = presented.split(".");
    const at = now();
    const session = sessionId && secret ? await store.getSession(sessionId) : null;
    if (!session || session.revokedAt || session.expiresAt <= at || !secret) {
      return { status: 401, body: { error: "unauthenticated" }, cookies: clearCookies() };
    }
    // A stale token usually means another tab refreshed first; its new cookies are already
    // in the browser, so this reply leaves them alone.
    if (!safeEqual(session.refreshHash, sha256(secret))) {
      return { status: 401, body: { error: "stale_session" } };
    }
    const user = await store.getUser(session.userId);
    if (!user) return { status: 401, body: { error: "unauthenticated" }, cookies: clearCookies() };

    const nextSecret = randomToken();
    const expiresAt = new Date(at.getTime() + SESSION_TTL_MS);
    await store.rotateSession(session.id, sha256(nextSecret), expiresAt);
    return {
      status: 200,
      body: { user: publicUser(user) },
      cookies: [
        accessCookie(user, session.id, at),
        cookie(REFRESH_COOKIE, `${session.id}.${nextSecret}`, "/api/auth", SESSION_TTL_MS / 1000),
      ],
    };
  };

  const me: Route["handler"] = async (ctx) => {
    const { user } = await requireUser(ctx);
    return { status: 200, body: { user: publicUser(user) } };
  };

  const consent: Route["handler"] = async (ctx) => {
    const { user } = await requireUser(ctx);
    const body = await readJson(ctx.req);
    const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    if (record.adult !== true || record.accept !== true) {
      throw new HttpError(400, "consent_required");
    }
    await store.setConsent(user.id, CONSENT_VERSION, now());
    const updated = (await store.getUser(user.id)) ?? user;
    return { status: 200, body: { user: publicUser(updated) } };
  };

  const logout: Route["handler"] = async (ctx) => {
    const sessionId = (ctx.cookies[REFRESH_COOKIE] ?? "").split(".")[0];
    if (sessionId) await store.revokeSession(sessionId, now());
    return { status: 200, body: { ok: true }, cookies: clearCookies() };
  };

  const logoutAll: Route["handler"] = async (ctx) => {
    const { user } = await requireUser(ctx);
    await store.revokeUserSessions(user.id, now());
    return { status: 200, body: { ok: true }, cookies: clearCookies() };
  };

  const deleteAccount: Route["handler"] = async (ctx) => {
    const { user } = await requireUser(ctx);
    const body = await readJson(ctx.req);
    if (typeof body !== "object" || body === null || (body as { confirm?: unknown }).confirm !== true) {
      throw new HttpError(400, "confirmation_required");
    }
    if (user.isDemo) throw new HttpError(403, "demo_account");
    await store.deleteUser(user.id);
    return { status: 200, body: { deleted: true }, cookies: clearCookies() };
  };

  const demo: Route["handler"] = async () => {
    if (!options.demoLogin) throw new HttpError(404, "not_found");
    const user = await store.findOrCreateUser(DEMO_EMAIL, true, newId(), now());
    return startSession(user);
  };

  return [
    { method: "POST", path: "/code", handler: requestCode },
    { method: "POST", path: "/verify", handler: verifyCode },
    { method: "POST", path: "/refresh", handler: refresh },
    { method: "GET", path: "/me", handler: me },
    { method: "POST", path: "/consent", handler: consent },
    { method: "POST", path: "/logout", handler: logout },
    { method: "POST", path: "/logout-all", handler: logoutAll },
    { method: "DELETE", path: "/account", handler: deleteAccount },
    { method: "POST", path: "/demo", handler: demo },
    { method: "GET", path: "/jwks", handler: () => ({ status: 200, body: key.jwks() }) },
  ];
}

export function publicUser(user: User) {
  return {
    email: user.email,
    isDemo: user.isDemo,
    consentRequired: user.consentVersion !== CONSENT_VERSION,
  };
}

function field(body: unknown, name: string): string {
  const value = typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;
  if (typeof value !== "string") throw new HttpError(400, `${name}_required`);
  return value;
}

export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) throw new HttpError(400, "invalid_email");
  return email;
}
