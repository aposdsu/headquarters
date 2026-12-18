// Example web pages for the link tests. Not a test file. Vitest tests start it
// on a free port (`startLinkPages`), and fake-link-server.ts serves the same
// pages to the end-to-end app servers.
//
// Pages are chosen by the Host header and the path, so a test reads
// http://news.test/article and the app connects to this server through
// LINK_TEST_ADDRESS.
//
// news.test
//   /article            full social tags, relative image, favicon, 1200x630
//   /fallback           only <title> and a meta description
//   /twitter            twitter:* tags only
//   /notitle            no title anywhere
//   /bad-image          og:image is a javascript: address
//   /video              og:type video with an image
//   /entities           a title with an HTML entity
//   /p/<n>              a page titled "Page <n>"
//   /slow               never answers
//   /drip               answers the headers, then one byte at a time forever
//   /forever            200 text/html that never ends
//   /echo               the request's headers as JSON
//   /json               {"ok":true} as application/json
//   /text, /xhtml       text/plain, application/xhtml+xml
//   /typed?type=<mime>  a short body with that content type
//   /big-length         3 MB html with a Content-Length
//   /big-stream         3 MB html streamed with no Content-Length
//   /hop/<n>            n redirects, then "Landed"
//   /to-metadata, /to-loopback, /to-port, /to-ftp, /to-other, /to-relative
//   /to-login, /to-signin, /to-servicelogin, /to-google, /to-microsoft
//   /login, /signin, /ServiceLogin, /doc
//   /status/<code>      that status with a small html body
//   /img/card.png       a 1x1 png; /img/vector.svg; /img/page.png is really html
//   /img/big.png        3 MB with a Content-Length; /img/big-stream.png without
// www.shop.test
//   /item               og:title only (no site name)
// files.test
//   /<name>.pdf         a one-page PDF, named by its address and its Content-Disposition
//                       (a name with "corrupt" in it is a PDF no reader can draw)
//   /<name>.png         a 400x300 PNG
//   /<name>.docx        a Word file's content type and a few bytes
// publish.x.test
//   /oembed?url=...     X's oEmbed answer for .../status/1001 (404 for any other)
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { onePagePdf, solidPng } from "./test-files.ts";

export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const page = (head: string, body = "<p>Hello</p>") =>
  `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;

const html = (res: ServerResponse, body: string, status = 200) => {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(body);
};

const redirect = (res: ServerResponse, to: string) => {
  res.writeHead(302, { location: to });
  res.end();
};

/** Writes filler until the client goes away (or `limit` bytes). */
function stream(res: ServerResponse, head: string, limit: number) {
  let sent = 0;
  const chunk = Buffer.alloc(64 * 1024, "a");
  res.write(head);
  const timer = setInterval(() => {
    if (res.destroyed || sent >= limit) {
      clearInterval(timer);
      if (!res.destroyed) res.end();
      return;
    }
    res.write(chunk);
    sent += chunk.length;
  }, 1);
  res.on("close", () => clearInterval(timer));
}

function drip(res: ServerResponse, every: number) {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.write("<html><head>");
  const timer = setInterval(() => res.write(" "), every);
  res.on("close", () => clearInterval(timer));
}

const ARTICLE = page(
  `<title>Fallback title</title>
<meta property="og:title" content="Spring Food Drive Wrap-up">
<meta property="og:description" content="Chapters collected 4,000 pounds of food across the county this spring.">
<meta property="og:site_name" content="The Daily Chronicle">
<meta property="og:image" content="/img/card.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<link rel="icon" href="/favicon.png">
<meta name="secret" content="never-keep-this">
<script>window.leak = "never-keep-this-script"</script>`,
  "<h1>Never keep this body text</h1>",
);

const OEMBED = {
  url: "https://twitter.com/jack/status/1001",
  author_name: "Jack Dorsey",
  author_url: "https://twitter.com/jack",
  html: '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">just setting up my chapter &amp; <a href="https://t.co/x">pic.twitter.com/x</a></p>&mdash; Jack Dorsey (@jack) <a href="https://twitter.com/jack/status/1001">March 21, 2006</a></blockquote>\n<script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script>\n',
  provider_name: "Twitter",
  type: "rich",
};

export type LinkPages = {
  server: Server;
  /** host:port to put in LINK_TEST_ADDRESS. */
  address: string;
  /** How many connections the server has accepted. */
  connections: () => number;
  /** How many requests reached `host` + `path` (no query), e.g. "news.test/article". */
  hits: (key: string) => number;
  /** The `url` of each oEmbed request, in order. */
  oembedQueries: string[];
  close: () => Promise<void>;
};

export function handleLinkRequest(
  req: IncomingMessage,
  res: ServerResponse,
  hits: Map<string, number>,
  oembedQueries: string[],
) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  const url = new URL(req.url ?? "/", "http://placeholder");
  const key = `${host}${url.pathname}`;
  hits.set(key, (hits.get(key) ?? 0) + 1);
  const path = url.pathname;

  if (host === "publish.x.test" && path === "/oembed") {
    const asked = url.searchParams.get("url") ?? "";
    oembedQueries.push(asked);
    if (!asked.includes("/status/1001")) {
      res.writeHead(404, { "content-type": "application/json" });
      return void res.end("{}");
    }
    res.writeHead(200, { "content-type": "application/json" });
    return void res.end(JSON.stringify(OEMBED));
  }
  if (host === "files.test" && path.endsWith(".pdf")) {
    const file = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${file}"`,
    });
    return void res.end(
      /corrupt/i.test(file) ? "%PDF-1.4\n%%EOF\n" : onePagePdf(),
    );
  }
  if (host === "files.test" && path.endsWith(".png")) {
    res.writeHead(200, { "content-type": "image/png" });
    return void res.end(solidPng(400, 300));
  }
  if (host === "files.test" && path.endsWith(".docx")) {
    res.writeHead(200, {
      "content-type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    return void res.end("PK\u0003\u0004 a Word file");
  }
  if (host === "www.shop.test" && path === "/item") {
    return html(res, page('<meta property="og:title" content="Blue mug">'));
  }

  const status = path.match(/^\/status\/(\d{3})$/);
  if (status) return html(res, page("<title>Status</title>"), +status[1]!);
  const hop = path.match(/^\/hop\/(\d+)$/);
  if (hop) {
    const n = +hop[1]!;
    if (n > 0) return redirect(res, `/hop/${n - 1}`);
    return html(res, page('<meta property="og:title" content="Landed">'));
  }
  const numbered = path.match(/^\/p\/(\d+)$/);
  if (numbered) {
    return html(
      res,
      page(`<meta property="og:title" content="Page ${numbered[1]}">`),
    );
  }

  switch (path) {
    case "/article":
      return html(res, ARTICLE);
    case "/fallback":
      return html(
        res,
        page(
          '<title>Plain Title</title><meta name="description" content="Meta desc">',
        ),
      );
    case "/twitter":
      return html(
        res,
        page(
          `<meta name="twitter:title" content="Tweeted title">
<meta name="twitter:description" content="Tweeted description">
<meta name="twitter:image" content="http://news.test/img/card.png">`,
        ),
      );
    case "/notitle":
      return html(res, page('<meta name="description" content="Only this">'));
    case "/bad-image":
      return html(
        res,
        page(
          '<meta property="og:title" content="Bad image"><meta property="og:image" content="javascript:alert(1)">',
        ),
      );
    case "/video":
      return html(
        res,
        page(
          '<meta property="og:title" content="A video"><meta property="og:type" content="video.other"><meta property="og:image" content="/img/card.png">',
        ),
      );
    case "/entities":
      return html(res, page("<title>Tom &amp; Jerry</title>"));
    case "/slow":
      return; // never answers
    case "/drip":
      return drip(res, 100);
    case "/forever":
      res.writeHead(200, { "content-type": "text/html" });
      return stream(res, "<html><head><title>Endless</title></head>", Infinity);
    case "/echo":
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(req.headers));
    case "/json":
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end('{"ok":true}');
    case "/text":
      res.writeHead(200, { "content-type": "text/plain" });
      return void res.end("plain");
    case "/xhtml":
      res.writeHead(200, { "content-type": "application/xhtml+xml" });
      return void res.end(
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>X</title></head></html>',
      );
    case "/typed": {
      res.writeHead(200, {
        "content-type": url.searchParams.get("type") ?? "text/plain",
      });
      return void res.end(PNG);
    }
    case "/big-length": {
      res.writeHead(200, {
        "content-type": "text/html",
        "content-length": String(3_000_000),
      });
      return stream(
        res,
        '<html><head><title>Big page</title><meta property="og:title" content="Big page"></head>',
        3_000_000,
      );
    }
    case "/big-stream":
      res.writeHead(200, { "content-type": "text/html" });
      return stream(
        res,
        '<html><head><title>Big page</title><meta property="og:title" content="Big page"></head>',
        3_000_000,
      );
    case "/to-metadata":
      return redirect(res, "http://169.254.169.254/latest/meta-data/");
    case "/to-loopback":
      return redirect(res, "http://127.0.0.1/");
    case "/to-port":
      return redirect(res, "http://news.test:8080/article");
    case "/to-ftp":
      return redirect(res, "ftp://news.test/file");
    case "/to-other":
      return redirect(res, "http://www.shop.test/item");
    case "/to-relative":
      return redirect(res, "/article");
    case "/to-login":
      return redirect(res, "http://news.test/login?next=/doc");
    case "/to-signin":
      return redirect(res, "/signin");
    case "/to-servicelogin":
      return redirect(res, "/ServiceLogin?continue=x");
    case "/to-google":
      return redirect(res, "http://accounts.google.com/v3/signin/identifier");
    case "/to-microsoft":
      return redirect(
        res,
        "http://login.microsoftonline.com/common/oauth2/authorize",
      );
    case "/login":
    case "/signin":
    case "/ServiceLogin":
      return html(res, page("<title>Sign in</title>"));
    case "/doc":
      return html(res, page('<meta property="og:title" content="A doc">'));
    case "/img/card.png":
      res.writeHead(200, { "content-type": "image/png" });
      return void res.end(PNG);
    case "/favicon.png":
      res.writeHead(200, { "content-type": "image/png" });
      return void res.end(PNG);
    case "/img/vector.svg":
      res.writeHead(200, { "content-type": "image/svg+xml" });
      return void res.end('<svg xmlns="http://www.w3.org/2000/svg"/>');
    case "/img/page.png":
      return html(res, page("<title>Not an image</title>"));
    case "/img/big.png":
      res.writeHead(200, {
        "content-type": "image/png",
        "content-length": String(3_000_000),
      });
      return stream(res, "", 3_000_000);
    case "/img/big-stream.png":
      res.writeHead(200, { "content-type": "image/png" });
      return stream(res, "", 3_000_000);
    default:
      return html(res, page("<title>Not found</title>"), 404);
  }
}

export async function startLinkPages(port = 0): Promise<LinkPages> {
  const hits = new Map<string, number>();
  const oembedQueries: string[] = [];
  let connections = 0;
  const server = createServer((req, res) =>
    handleLinkRequest(req, res, hits, oembedQueries),
  );
  server.on("connection", () => connections++);
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
  const { port: actual } = server.address() as AddressInfo;
  return {
    server,
    address: `127.0.0.1:${actual}`,
    connections: () => connections,
    hits: (key) => hits.get(key) ?? 0,
    oembedQueries,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
