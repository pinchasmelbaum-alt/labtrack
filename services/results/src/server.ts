import { createServer } from "node:http";
import { createHandler } from "./app.ts";

const SERVICE = "results-service";
const DEFAULT_PORT = 3002;

const port = Number(process.env.PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`PORT must be an integer between 1 and 65535, got "${process.env.PORT}"`);
}
const version = process.env.APP_VERSION ?? "dev";

const server = createServer(createHandler({ service: SERVICE, version }));
// Longer than the gateway's idle timeout, so the gateway never reuses a closed connection.
server.keepAliveTimeout = 65_000;

server.listen(port, () => {
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), level: "info", service: SERVICE, msg: "listening", port, version })}\n`,
  );
});

function shutdown(signal: string): void {
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), level: "info", service: SERVICE, msg: "shutting down", signal })}\n`,
  );
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  // If open requests do not finish in time, exit anyway so the container can stop.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
