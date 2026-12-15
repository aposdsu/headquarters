// A fake R2 for the end-to-end tests. Not a test file. Run with
//   PORT=3104 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/support/fake-r2-server.ts
// Playwright starts it (playwright.config.ts) and waits on GET /__fake/health.
// The app talks to it instead of Cloudflare when R2_TEST_URL points here, and
// the browser uploads to it directly, so it answers CORS preflights.
// Besides R2's S3 API (support/fake-r2.ts) it has, for the tests:
//   GET /__fake/keys              every key held, as JSON
//   GET /__fake/object/<key>      one object's bytes, with its content type
import { createServer } from "node:http";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";

const port = Number(process.env.PORT);
const endpoint = `http://localhost:${port}`;
const r2 = createFakeR2({
  bucket: "hq-e2e-private",
  endpoint,
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT, HEAD, DELETE, OPTIONS",
  "access-control-allow-headers": "*",
  "access-control-expose-headers": "etag",
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", endpoint);
  const send = (status: number, body: string | Uint8Array, type: string) => {
    res.writeHead(status, { ...CORS, "content-type": type });
    res.end(body);
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    return void res.end();
  }
  if (url.pathname === "/__fake/health") return send(200, "ok", "text/plain");
  if (url.pathname === "/__fake/keys") {
    return send(200, JSON.stringify(r2.keys()), "application/json");
  }
  if (url.pathname.startsWith("/__fake/object/")) {
    const key = decodeURIComponent(
      url.pathname.slice("/__fake/object/".length),
    );
    const body = r2.read(key);
    return body
      ? send(200, body, "application/octet-stream")
      : send(404, "", "text/plain");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const answer = await r2.storage.fetch(url, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  const out: Record<string, string> = { ...CORS };
  answer.headers.forEach((value, name) => (out[name] = value));
  res.writeHead(answer.status, out);
  res.end(Buffer.from(await answer.arrayBuffer()));
}).listen(port);
