import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export type LogEntry = Record<string, unknown>;

export interface AppOptions {
  service: string;
  version: string;
  log?: (entry: LogEntry) => void;
}

export type Handler = (req: IncomingMessage, res: ServerResponse) => void;

// An incoming request id is kept only if it looks like one we would generate,
// so a caller cannot inject arbitrary text into our logs.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

const writeLog = (entry: LogEntry): void => {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
};

export function createHandler(options: AppOptions): Handler {
  const log = options.log ?? writeLog;

  return (req, res) => {
    const started = performance.now();
    const incoming = req.headers["x-request-id"];
    const requestId =
      typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    res.setHeader("x-request-id", requestId);

    // Only the path is logged: query strings and bodies may hold personal data.
    const path = new URL(req.url ?? "/", "http://localhost").pathname;

    res.on("finish", () => {
      log({
        time: new Date().toISOString(),
        level: "info",
        service: options.service,
        requestId,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      });
    });

    if (path === "/health") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, { error: "method_not_allowed" }, { allow: "GET, HEAD" });
        return;
      }
      sendJson(res, 200, { status: "ok", service: options.service, version: options.version });
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  };
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}
