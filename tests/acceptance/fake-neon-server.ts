// A fake Neon for the end-to-end tests. Not a test file. Run with
//   PORT=3105 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-neon-server.ts
// Playwright starts it (playwright.config.ts) and waits on GET /__fake/health.
// The app talks to it instead of Neon when NEON_API_URL points at
// http://localhost:<PORT>/api/v2, with NEON_API_KEY=e2e-neon-key and
// NEON_PROJECT_ID=e2e-neon-project.
//
// Neon's side, with Neon's path:
//   GET /api/v2/projects/{id}   project details: { project: { compute_time_seconds,
//                               data_transfer_bytes, consumption_period_start } }
//                               401 without the right bearer key, 404 for another id
//   GET /api/v2/projects/{id}/operations?limit=N   the project's recent operations
//                               { operations: [{id, action, status, created_at, updated_at,
//                               total_duration_ms}] }. Not counted as a project read; "500" and
//                               "hang" apply to it as to the project read.
// The tests' control API (one project, so tests that change it take a lock):
//   POST /__fake/set    {hours?, transferBytes?, periodDaysAgo?, mode?}
//                       mode: "ok" | "500" | "malformed" | "hang"
//                       periodDaysAgo: how long ago the period started (default 10)
//   POST /__fake/reset  back to 10 hours, no transfer, 10 days in, "ok"
//   GET  /__fake/reads  how many project reads were made
//   GET  /__fake/health
import { createServer } from "node:http";

type State = {
  hours: number;
  transferBytes: number;
  periodDaysAgo: number;
  mode: "ok" | "500" | "malformed" | "hang";
};
const fresh = (): State => ({
  hours: 10,
  transferBytes: 0,
  periodDaysAgo: 10,
  mode: "ok",
});
let state = fresh();
let reads = 0;
const hanging = new Set<import("node:http").ServerResponse>();

const send = (
  res: import("node:http").ServerResponse,
  status: number,
  body: unknown,
) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/__fake/health") return send(res, 200, { ok: true });
  if (url.pathname === "/__fake/reads") return send(res, 200, { reads });
  if (url.pathname === "/__fake/reset" && req.method === "POST") {
    state = fresh();
    return send(res, 200, { ok: true });
  }
  if (url.pathname === "/__fake/set" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      state = {
        hours: body.hours ?? state.hours,
        transferBytes: body.transferBytes ?? state.transferBytes,
        periodDaysAgo: body.periodDaysAgo ?? state.periodDaysAgo,
        mode: body.mode ?? state.mode,
      };
      send(res, 200, { ok: true });
    });
    return;
  }
  const operations = /^\/api\/v2\/projects\/([^/]+)\/operations$/.exec(
    url.pathname,
  );
  if (operations && req.method === "GET") {
    if (req.headers.authorization !== "Bearer e2e-neon-key")
      return send(res, 401, { message: "unauthorized" });
    if (operations[1] !== "e2e-neon-project")
      return send(res, 404, { message: "project not found" });
    if (state.mode === "hang") {
      hanging.add(res);
      res.on("close", () => hanging.delete(res));
      return;
    }
    if (state.mode === "500") return send(res, 500, { message: "down" });
    if (state.mode === "malformed") return send(res, 200, "<html>oops</html>");
    const at = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000).toISOString();
    const limit = Number(url.searchParams.get("limit") ?? 10);
    const all = [
      ["start_compute", "finished", 90, 4000],
      ["suspend_compute", "finished", 60, 1200],
      ["start_compute", "failed", 30, 9000],
      ["suspend_compute", "finished", 10, 1100],
    ].map(([action, status, minutes, ms], i) => ({
      id: `e2e-operation-${i + 1}`,
      action,
      status,
      created_at: at(minutes as number),
      updated_at: at((minutes as number) - 1),
      total_duration_ms: ms,
    }));
    return send(res, 200, { operations: all.slice(0, limit) });
  }
  if (url.pathname.startsWith("/api/v2/projects/") && req.method === "GET") {
    reads += 1;
    if (req.headers.authorization !== "Bearer e2e-neon-key")
      return send(res, 401, { message: "unauthorized" });
    if (url.pathname !== "/api/v2/projects/e2e-neon-project")
      return send(res, 404, { message: "project not found" });
    if (state.mode === "hang") {
      hanging.add(res);
      res.on("close", () => hanging.delete(res));
      return;
    }
    if (state.mode === "500") return send(res, 500, { message: "down" });
    if (state.mode === "malformed") return send(res, 200, "<html>oops</html>");
    return send(res, 200, {
      project: {
        compute_time_seconds: Math.round(state.hours * 3600),
        data_transfer_bytes: state.transferBytes,
        consumption_period_start: new Date(
          Date.now() - state.periodDaysAgo * 86_400_000,
        ).toISOString(),
      },
    });
  }
  send(res, 404, { message: "not found" });
});

server.listen(Number(process.env.PORT));
process.on("SIGTERM", () => {
  for (const res of hanging) res.destroy();
  server.close(() => process.exit(0));
});
