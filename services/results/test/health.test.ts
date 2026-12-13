import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { createHandler, type LogEntry } from "../src/app.ts";

const SERVICE = "results-service";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let server: Server;
let base: string;
const logs: LogEntry[] = [];

before(async () => {
  server = createServer(
    createHandler({ service: SERVICE, version: "test", log: (entry) => logs.push(entry) }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  logs.length = 0;
});

// The log entry is written when the response finishes, which can be a tick after fetch resolves.
async function lastLog(): Promise<LogEntry> {
  for (let i = 0; i < 50 && logs.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  const entry = logs.at(-1);
  assert.ok(entry, "expected a log entry");
  return entry;
}

test("GET /health answers 200 with the service name and version", async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { status: "ok", service: SERVICE, version: "test" });
});

test("HEAD /health answers 200 without a body", async () => {
  const res = await fetch(`${base}/health`, { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "");
});

test("a request without an id gets a new UUID in x-request-id", async () => {
  const res = await fetch(`${base}/health`);
  assert.match(res.headers.get("x-request-id") ?? "", UUID);
});

test("a valid incoming x-request-id is kept, so it can follow the request across services", async () => {
  const id = "abc12345-trace";
  const res = await fetch(`${base}/health`, { headers: { "x-request-id": id } });
  assert.equal(res.headers.get("x-request-id"), id);
  assert.equal((await lastLog()).requestId, id);
});

test("an invalid incoming x-request-id is replaced", async () => {
  const res = await fetch(`${base}/health`, { headers: { "x-request-id": "bad id <script>" } });
  assert.match(res.headers.get("x-request-id") ?? "", UUID);
});

test("unknown paths answer 404 in JSON", async () => {
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "not_found" });
});

test("POST /health answers 405 with an Allow header", async () => {
  const res = await fetch(`${base}/health`, { method: "POST" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET, HEAD");
});

test("the log has the path but never the query string", async () => {
  await fetch(`${base}/health?email=someone@example.com`);
  const entry = await lastLog();
  assert.equal(entry.path, "/health");
  assert.equal(entry.status, 200);
  assert.equal(entry.service, SERVICE);
  assert.ok(!JSON.stringify(entry).includes("someone@example.com"));
});
