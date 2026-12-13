import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export type LogEntry = Record<string, unknown>;
export type Logger = (entry: LogEntry) => void;

/** What a route returns; the handler turns it into the HTTP response. */
export interface Reply {
  status: number;
  body?: unknown;
  cookies?: string[];
}

export interface RequestContext {
  req: IncomingMessage;
  method: string;
  path: string;
  requestId: string;
  cookies: Record<string, string>;
  /** Client address as the gateway saw it. */
  ip: string;
  log: Logger;
}

export interface Route {
  method: "GET" | "POST" | "DELETE";
  path: string;
  handler: (ctx: RequestContext) => Promise<Reply> | Reply;
}

export interface AppOptions {
  service: string;
  version: string;
  log?: Logger;
  routes?: Route[];
}

export type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** Thrown by route code for an expected client error; becomes a JSON error reply. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// An incoming request id is kept only if it looks like one we would generate,
// so a caller cannot inject arbitrary text into our logs.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export const writeLog: Logger = (entry) => {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
};

export function createHandler(options: AppOptions): Handler {
  const log = options.log ?? writeLog;
  const routes = options.routes ?? [];

  return (req, res) => {
    const started = performance.now();
    const incoming = req.headers["x-request-id"];
    const requestId =
      typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    res.setHeader("x-request-id", requestId);

    // Only the path is logged: query strings and bodies may hold personal data.
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const method = req.method ?? "GET";

    res.on("finish", () => {
      log({
        time: new Date().toISOString(),
        level: "info",
        service: options.service,
        requestId,
        method,
        path,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      });
    });

    if (path === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(res, 405, { error: "method_not_allowed" }, [], { allow: "GET, HEAD" });
        return;
      }
      sendJson(res, 200, { status: "ok", service: options.service, version: options.version });
      return;
    }

    const forPath = routes.filter((route) => route.path === path);
    if (forPath.length === 0) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    const route = forPath.find((candidate) => candidate.method === method);
    if (!route) {
      const allow = forPath.map((candidate) => candidate.method).join(", ");
      sendJson(res, 405, { error: "method_not_allowed" }, [], { allow });
      return;
    }

    const ctx: RequestContext = {
      req,
      method,
      path,
      requestId,
      cookies: parseCookies(req.headers.cookie),
      ip: clientIp(req),
      log,
    };

    Promise.resolve()
      .then(() => route.handler(ctx))
      .then(
        (reply) => sendJson(res, reply.status, reply.body ?? null, reply.cookies ?? []),
        (error: unknown) => {
          if (error instanceof HttpError) {
            sendJson(res, error.status, { error: error.code });
            return;
          }
          log({
            time: new Date().toISOString(),
            level: "error",
            service: options.service,
            requestId,
            path,
            msg: "unhandled error",
            error: error instanceof Error ? error.message : String(error),
          });
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        },
      );
  };
}

/** Reads a small JSON body. State-changing calls must be JSON, which also blocks plain HTML form posts. */
export async function readJson(req: IncomingMessage, limitBytes = 10_000): Promise<unknown> {
  const type = req.headers["content-type"] ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "json_required");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limitBytes) throw new HttpError(413, "body_too_large");
    chunks.push(buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      // A malformed cookie is ignored rather than failing the request.
    }
  }
  return cookies;
}

// The gateway is the only way in, and Caddy replaces X-Forwarded-For with the real client address.
function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  const first = typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : undefined;
  return first || req.socket.remoteAddress || "unknown";
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  cookies: string[] = [],
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  if (cookies.length > 0) res.setHeader("set-cookie", cookies);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}
