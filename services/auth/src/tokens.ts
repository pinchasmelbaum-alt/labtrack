import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  randomInt,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";

/** A 6-digit code, uniformly random (leading zeros allowed). */
export function newLoginCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** Codes are stored as a keyed hash, bound to the address they were sent to. */
export function hashCode(pepper: string, email: string, code: string): string {
  return createHmac("sha256", pepper).update(`${email}\n${code}`).digest("base64url");
}

/** Client addresses are only kept hashed, for rate limiting. */
export function hashIp(pepper: string, ip: string): string {
  return createHmac("sha256", pepper).update(`ip\n${ip}`).digest("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export interface AccessClaims {
  sub: string;
  sid: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

export const ISSUER = "labtrack-auth";
export const AUDIENCE = "labtrack";

/** RS256 signing key. Other services verify with the public half from /jwks. */
export class SigningKey {
  readonly kid: string;
  private readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;

  constructor(privateKey: KeyObject) {
    this.privateKey = privateKey;
    this.publicKey = createPublicKey(privateKey);
    const der = this.publicKey.export({ type: "spki", format: "der" });
    this.kid = createHash("sha256").update(der).digest("base64url").slice(0, 16);
  }

  /** Accepts a PEM, or a PEM encoded as one base64 line (easier to keep in .env). */
  static fromEnv(value: string): SigningKey {
    const pem = value.trim().startsWith("-----BEGIN")
      ? value
      : Buffer.from(value.trim(), "base64").toString("utf8");
    return new SigningKey(createPrivateKey(pem));
  }

  static generate(): SigningKey {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    return new SigningKey(privateKey);
  }

  sign(claims: AccessClaims): string {
    const header = b64json({ alg: "RS256", typ: "JWT", kid: this.kid });
    const payload = b64json(claims);
    const signature = sign("sha256", Buffer.from(`${header}.${payload}`), this.privateKey);
    return `${header}.${payload}.${signature.toString("base64url")}`;
  }

  jwks(): { keys: Record<string, unknown>[] } {
    const jwk = this.publicKey.export({ format: "jwk" });
    return { keys: [{ ...jwk, kid: this.kid, alg: "RS256", use: "sig" }] };
  }
}

/** Verifies an RS256 token against one public key. Returns the claims, or null for any problem. */
export function verifyAccessToken(
  token: string,
  publicKey: KeyObject,
  nowSeconds: number,
): AccessClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  try {
    const head = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as { alg?: unknown };
    if (head.alg !== "RS256") return null;
    const valid = verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature, "base64url"),
    );
    if (!valid) return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AccessClaims;
    if (claims.iss !== ISSUER || claims.aud !== AUDIENCE) return null;
    if (typeof claims.exp !== "number" || claims.exp <= nowSeconds) return null;
    if (typeof claims.sub !== "string" || typeof claims.sid !== "string") return null;
    return claims;
  } catch {
    return null;
  }
}

function b64json(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
