import { createServer } from "node:http";
import { createHandler, writeLog } from "./app.ts";
import { authRoutes } from "./auth.ts";
import { LogMailer, type Mailer, SesMailer } from "./mailer.ts";
import { PgStore } from "./pg-store.ts";
import { randomToken, SigningKey } from "./tokens.ts";

const SERVICE = "auth-service";
const DEFAULT_PORT = 3001;

const say = (msg: string, extra: Record<string, unknown> = {}, level = "info") =>
  writeLog({ time: new Date().toISOString(), level, service: SERVICE, msg, ...extra });

const port = Number(process.env.PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`PORT must be an integer between 1 and 65535, got "${process.env.PORT}"`);
}
const version = process.env.APP_VERSION ?? "dev";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

// Without a fixed key every restart signs with a new one: sessions survive (they live in the
// database) but other services must fetch the new public key. deploy.sh sets a fixed key.
let key: SigningKey;
if (process.env.JWT_PRIVATE_KEY) {
  key = SigningKey.fromEnv(process.env.JWT_PRIVATE_KEY);
} else {
  key = SigningKey.generate();
  say("JWT_PRIVATE_KEY is not set, using a temporary signing key", {}, "warn");
}

let pepper = process.env.OTP_PEPPER ?? "";
if (!pepper) {
  pepper = randomToken();
  say("OTP_PEPPER is not set, using a temporary one", {}, "warn");
}

const mailMode = process.env.MAIL_MODE ?? "ses";
let mailer: Mailer;
if (mailMode === "log") {
  mailer = new LogMailer(writeLog);
  say("MAIL_MODE=log: login codes are written to the log, not emailed", {}, "warn");
} else {
  const from = process.env.MAIL_FROM;
  if (!from) throw new Error("MAIL_FROM is required when MAIL_MODE is ses");
  mailer = new SesMailer(from, process.env.AWS_REGION ?? "eu-north-1");
}

const store = new PgStore(databaseUrl);
await store.migrate((msg) => say(msg));

const routes = authRoutes({
  store,
  mailer,
  key,
  pepper,
  cookieSecure: process.env.COOKIE_SECURE !== "false",
  demoLogin: process.env.DEMO_LOGIN !== "false",
});

const server = createServer(createHandler({ service: SERVICE, version, routes }));
// Longer than the gateway's idle timeout, so the gateway never reuses a closed connection.
server.keepAliveTimeout = 65_000;

server.listen(port, () => say("listening", { port, version, mailMode, kid: key.kid }));

function shutdown(signal: string): void {
  say("shutting down", { signal });
  server.close(() => {
    store.close().finally(() => process.exit(0));
  });
  server.closeIdleConnections();
  // If open requests do not finish in time, exit anyway so the container can stop.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
