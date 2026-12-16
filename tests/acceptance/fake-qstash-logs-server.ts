// A fake of QStash's logs API for the end-to-end tests. Not a test file. Run with
//   PORT=3106 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-qstash-logs-server.ts
// The app talks to it when QSTASH_URL points at http://localhost:<PORT> and
// QSTASH_TOKEN=e2e-qstash-token. No signing keys are set, so the app still
// publishes nothing.
//
// QStash's side:
//   GET /v2/logs?state=ACTIVE&fromDate=<ms>&count=100[&cursor=..]
//       { cursor?, logs: [{ time, messageId, state }] }
// The tests' control API (shared by the run, so tests that change it take a lock):
//   POST /__fake/set    {events?, mode?}   mode: "ok" | "500"
//   GET  /__fake/health
import { createServer } from "node:http";

let state = { events: 40, mode: "ok" };

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/__fake/health") return send(200, { ok: true });
  if (url.pathname === "/__fake/set" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      state = { ...state, ...JSON.parse(raw || "{}") };
      send(200, { ok: true });
    });
    return;
  }
  if (url.pathname === "/v2/logs" && req.method === "GET") {
    if (req.headers.authorization !== "Bearer e2e-qstash-token")
      return send(401, { error: "unauthorized" });
    if (state.mode === "500") return send(500, { error: "down" });
    const from = Number(url.searchParams.get("cursor") ?? 0);
    const to = Math.min(state.events, from + 100);
    return send(200, {
      ...(to < state.events ? { cursor: String(to) } : {}),
      logs: Array.from({ length: to - from }, (_, i) => ({
        time: Date.now(),
        messageId: `msg-${from + i}`,
        state: "ACTIVE",
      })),
    });
  }
  send(404, { error: "not found" });
}).listen(Number(process.env.PORT));
process.on("SIGTERM", () => process.exit(0));
