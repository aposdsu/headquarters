// A fake web for the end-to-end tests. Not a test file. Run with
//   PORT=3107 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-link-server.ts
// Playwright starts it (playwright.config.ts) and waits on GET /__fake/health.
// The app connects to it for every host ending in .test when it has
// APP_TEST_PAGES=1 and LINK_TEST_ADDRESS=127.0.0.1:<this port>; the real Host
// header and path still arrive, and the pages it serves are listed in
// link-test-pages.ts (news.test, www.shop.test, publish.x.test).
import { createServer } from "node:http";
import { handleLinkRequest } from "./link-test-pages.ts";

const hits = new Map<string, number>();
const oembedQueries: string[] = [];

createServer((req, res) => {
  if (req.url === "/__fake/health") {
    res.writeHead(200);
    return void res.end("ok");
  }
  handleLinkRequest(req, res, hits, oembedQueries);
}).listen(Number(process.env.PORT), "127.0.0.1");
