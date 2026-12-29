// A fake for the services the Services page reads that have no fake of their own.
// Not a test file. Playwright's web server runs it with
//   PORT=<E2E_PORT + 9> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-services-server.ts
// and waits on GET /__fake/health. The app is given
//   CLOUDFLARE_TEST_URL=http://localhost:<PORT>/client/v4
//   POSTHOG_TEST_URL=http://localhost:<PORT>
//   STATUS_TEST_URL=http://localhost:<PORT>/status
//
// The services' side, with their paths:
//   GET  /client/v4/accounts/{id}/audit_logs?since=&per_page=      Bearer e2e-cloudflare-read
//   GET  /client/v4/accounts/{id}/registrar/registrations/{domain} Bearer e2e-cloudflare-read
//   POST /api/projects/{id}/query/  {query:{kind:"HogQLQuery", query}}  Bearer e2e-posthog-read
//        told apart by "people_a_day", "pages_opened" or "errors_this_month" in the query text
//   GET  /status/{slug}/api/v2/status.json   vercel, qstash, cloudflare, domain, github
//   GET  /status/{slug}/incidents.json       google-workspace, google-cloud
// The tests' control API:
//   POST /__fake/set     {service, mode}  mode "ok" | "problem" (the status page reports an incident)
//   POST /__fake/reset   every service back to "ok"
//   GET  /__fake/reads?service=<slug>  reads of that service (its API and its status page)
//   GET  /__fake/changes   requests that were not reads (the PostHog query is a read)
//   GET  /__fake/health
import { createServer, type ServerResponse } from "node:http";

const modes = new Map<string, "ok" | "problem">();
const reads = new Map<string, number>();
let changes = 0;
const count = (slug: string) => reads.set(slug, (reads.get(slug) ?? 0) + 1);

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const day = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const method = req.method ?? "GET";
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (path === "/__fake/health") return send(res, 200, { ok: true });
    if (path === "/__fake/reads")
      return send(res, 200, {
        reads: reads.get(url.searchParams.get("service") ?? "") ?? 0,
      });
    if (path === "/__fake/changes") return send(res, 200, { changes });
    if (path === "/__fake/reset" && method === "POST") {
      modes.clear();
      return send(res, 200, { ok: true });
    }
    if (path === "/__fake/set" && method === "POST") {
      const { service, mode } = JSON.parse(raw || "{}");
      modes.set(service, mode);
      return send(res, 200, { ok: true });
    }

    const cloudflare =
      /^\/client\/v4\/accounts\/[^/]+\/(audit_logs|registrar\/registrations\/([^/]+))$/.exec(
        path,
      );
    const posthog = /^\/api\/projects\/[^/]+\/query\/$/.exec(path);
    const status = /^\/status\/([^/]+)\/api\/v2\/status\.json$/.exec(path);
    const incidents = /^\/status\/([^/]+)\/incidents\.json$/.exec(path);

    if (method !== "GET" && !(posthog && method === "POST")) changes += 1;

    if (cloudflare && method === "GET") {
      const audit = cloudflare[1] === "audit_logs";
      count(audit ? "cloudflare" : "domain");
      if (bearer !== "e2e-cloudflare-read")
        return send(res, 403, {
          success: false,
          errors: [{ message: "forbidden" }],
        });
      if (audit) {
        const size = Number(url.searchParams.get("per_page") ?? 20);
        const rows = [
          ["dns_record.create", "owner@example.test", 1],
          ["zone_setting.edit", "owner@example.test", 3],
          ["dns_record.delete", "owner@example.test", 6],
        ].map(([type, email, hours], i) => ({
          id: `e2e-audit-${i + 1}`,
          action: { type, result: true },
          actor: { email, type: "user" },
          resource: {
            type: String(type).split(".")[0],
            id: `e2e-resource-${i + 1}`,
          },
          when: new Date(Date.now() - Number(hours) * 3_600_000).toISOString(),
        }));
        return send(res, 200, { success: true, result: rows.slice(0, size) });
      }
      return send(res, 200, {
        success: true,
        result: {
          domain_name: decodeURIComponent(cloudflare[2]),
          expires_at: "2027-06-15T00:00:00Z",
          auto_renew: true,
          status: "active",
        },
      });
    }

    if (posthog) {
      count("posthog");
      if (bearer !== "e2e-posthog-read")
        return send(res, 401, { detail: "Invalid token" });
      const text: string = JSON.parse(raw || "{}")?.query?.query ?? "";
      if (text.includes("people_a_day"))
        return send(res, 200, {
          columns: ["day", "people"],
          results: Array.from({ length: 13 }, (_, i) => [
            day(12 - i),
            3 + (i % 5),
          ]),
        });
      if (text.includes("pages_opened"))
        return send(res, 200, {
          columns: ["pathname", "opened"],
          results: [
            ["/", 40],
            ["/events/7", 12],
            ["/members/leak@example.test", 9],
            ["leak@example.test", 4],
            ["/system/services", 2],
          ],
        });
      if (text.includes("errors_this_month"))
        return send(res, 200, { columns: ["errors"], results: [[2]] });
      return send(res, 400, { detail: "unknown query" });
    }

    if (status && method === "GET") {
      count(status[1]);
      const problem = modes.get(status[1]) === "problem";
      return send(res, 200, {
        status: {
          indicator: problem ? "minor" : "none",
          description: problem
            ? "Partially degraded service"
            : "All Systems Operational",
        },
      });
    }

    if (incidents && method === "GET") {
      count(incidents[1]);
      const problem = modes.get(incidents[1]) === "problem";
      return send(
        res,
        200,
        problem
          ? [
              {
                id: "e2e-incident-1",
                begin: new Date(Date.now() - 3_600_000).toISOString(),
                service_name:
                  incidents[1] === "google-cloud"
                    ? "Google Cloud"
                    : "Google Workspace",
                affected_products: [{ title: "Core", id: "core" }],
                most_recent_update: { status: "SERVICE_DISRUPTION" },
              },
            ]
          : [],
      );
    }
    send(res, 404, { message: "not found" });
  });
});

server.listen(Number(process.env.PORT));
process.on("SIGTERM", () => {
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
