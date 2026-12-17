// Acceptance tests for reading a link safely, server side. Vitest, no database.
// The pasted-link screens are in link-previews.spec.ts; the cache, the rate
// limit and the image route are in link-previews.test.ts.
//
// The public surface these tests build to (written before any code):
//   server/links/address.ts  isPublicAddress(ip: string): boolean
//     false for private, loopback, link-local, 100.64.0.0/10, multicast, reserved,
//     unspecified, documentation and benchmarking ranges, the cloud metadata
//     addresses (169.254.169.254, fd00:ec2::254), fc00::/7, fe80::/10, ::1, ::,
//     and the IPv4-mapped, NAT64, 6to4 and Teredo forms that hide one of those.
//   server/links/reader.ts   readUrl(url, { want, maxBytes?, env?, onRedirect? })
//     want: "html" | "image" | "json" | "headers"; maxBytes defaults to 1 MB; env defaults to process.env
//     onRedirect?: (location: URL) => "follow" | "stop"; "stop" returns ok:true with the 3xx
//       status and `url` set to the Location
//     -> { ok: true, url (final, after redirects), status, contentType, body: Buffer (empty for "headers") }
//      | { ok: false, reason: "refused" | "unreachable" | "timeout" | "too-large" | "wrong-type" | "status", status? }
//     Only http and https, only ports 80 and 443, no user:password. The host is resolved with
//     `lookup(host, { all: true })` from "node:dns/promises", and it is refused when ANY answer
//     isn't public; the connection goes to the address that was checked (one lookup per hop).
//     IP-literal hosts are checked without DNS. Each redirect is checked the same way; 3 are
//     followed and a 4th is "refused". 5 seconds in all ("timeout"). html: a body over maxBytes
//     (declared or streamed) is cut at the cap and still ok:true. image and json: "too-large".
//     A final status that isn't 2xx is "status" for html, image and json; "headers" is ok:true
//     with whatever status came back and reads no body. No Cookie or Authorization header is sent.
//   Test seam: with APP_TEST_PAGES=1 and LINK_TEST_ADDRESS=host:port in `env`, every host ending
//     in .test connects to that address (the Host header and path are unchanged) and its address
//     check is skipped. Nothing else changes: IP literals and other names are still checked.
//   server/links/preview.ts  readLinkPreview(url, env?) -> LinkPreview | null
//     { url, kind: "page" | "x-post", site, title, description, imageUrl, iconUrl,
//       imageWidth, imageHeight, video, author?: { name, handle } }
//     title: og:title, twitter:title, then <title>; description: og:description, twitter:description,
//     meta description; site: og:site_name, else the host without "www."; image: og:image or
//     twitter:image against the final address, http(s) only; icon: <link rel="icon"> against the
//     final address; imageWidth/imageHeight: og:image:width/height as numbers, else null;
//     video: true for og:type video.* or an og:video tag. null when there is no title or anything fails.
//     X posts (x.com or twitter.com /<user>/status/<id>) go through
//     https://publish.twitter.com/oembed?url=<post>, which is http://publish.x.test/oembed in
//     the test seam: kind "x-post", site "X", author { name, handle } (handle with or without "@"),
//     the post's text in the title or description. A failed oEmbed falls back to the page, else null.
//   server/links/check.ts    checkLinkOpens(url, env?) -> "public" | "sign-in" | "not-found" | "unreachable"
//   server/features/startup.ts  checkTestSettings throws in production when LINK_TEST_ADDRESS is set.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

const dns = vi.hoisted(() => ({
  answers: new Map<string, { address: string; family: number }[]>(),
  calls: [] as string[],
  /** Answers handed out one lookup at a time (the last one repeats). */
  sequences: new Map<string, { address: string; family: number }[][]>(),
}));
vi.mock("node:dns/promises", () => {
  const lookup = async (host: string) => {
    dns.calls.push(host);
    const sequence = dns.sequences.get(host);
    if (sequence) return sequence.length > 1 ? sequence.shift()! : sequence[0]!;
    const answer = dns.answers.get(host);
    if (!answer) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
        code: "ENOTFOUND",
      });
    }
    return answer;
  };
  return { lookup, default: { lookup } };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier.slice("@root/".length));
}

let pages: LinkPages;
beforeAll(async () => {
  pages = await startLinkPages();
});
afterAll(async () => {
  await pages.close();
});
beforeEach(() => {
  dns.answers.clear();
  dns.sequences.clear();
  dns.calls.length = 0;
});
afterEach(() => {
  delete process.env.APP_TEST_PAGES;
  delete process.env.LINK_TEST_ADDRESS;
});

const seam = () => ({
  APP_TEST_PAGES: "1",
  LINK_TEST_ADDRESS: pages.address,
});
const v4 = (address: string) => ({ address, family: 4 });
const v6 = (address: string) => ({ address, family: 6 });

async function read(
  url: string,
  options: Record<string, unknown> = { want: "html" },
  env: Record<string, string | undefined> = seam(),
) {
  const { readUrl } = await load("@root/server/links/reader.ts");
  return readUrl(url, { env, ...options });
}

// ---- which addresses are public ----------------------------------------------

describe("Which addresses HQ will connect to", () => {
  const refused = [
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.100.100.100",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.20.10.5",
    "172.31.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.168.0.1",
    "192.168.255.255",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "239.255.255.255",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fdff:ffff::1",
    "fd00:ec2::254",
    "fe80::1",
    "febf::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:192.168.1.1",
    "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::10.0.0.1",
    "2002:7f00:1::1",
    "2002:a9fe:a9fe::1",
    "2002:0a00:0001::",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
  ];
  const allowed = [
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
    "11.0.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "169.253.255.255",
    "169.255.0.1",
    "172.15.255.255",
    "172.32.0.1",
    "192.169.0.1",
    "223.255.255.255",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "::ffff:8.8.8.8",
  ];

  it.each(refused)("Confirm %s is refused", async (ip) => {
    const { isPublicAddress } = await load("@root/server/links/address.ts");
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(allowed)("Confirm %s is allowed", async (ip) => {
    const { isPublicAddress } = await load("@root/server/links/address.ts");
    expect(isPublicAddress(ip)).toBe(true);
  });

  it("Confirm text that isn't an address is refused", async () => {
    const { isPublicAddress } = await load("@root/server/links/address.ts");
    for (const text of ["", "localhost", "999.1.1.1", "8.8.8", "not an ip"]) {
      expect(isPublicAddress(text), text).toBe(false);
    }
  });
});

// ---- what a URL may be ---------------------------------------------------------

describe("Which URLs HQ will read", () => {
  it("Confirm anything but http and https is refused without a connection", async () => {
    for (const url of [
      "ftp://news.test/file",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,hi",
      "gopher://news.test/",
      "not a url",
    ]) {
      expect(await read(url), url).toEqual({ ok: false, reason: "refused" });
    }
    expect(pages.connections()).toBe(0);
  });

  it("Confirm only ports 80 and 443 are allowed", async () => {
    const before = pages.connections();
    for (const url of [
      "http://news.test:8080/article",
      "http://news.test:22/article",
      "https://news.test:8443/article",
      "http://news.test:3000/article",
    ]) {
      expect(await read(url), url).toEqual({ ok: false, reason: "refused" });
    }
    expect(pages.connections()).toBe(before);
    const ok = await read("http://news.test:80/article");
    expect(ok.ok).toBe(true);
  });

  it("Confirm a URL with a user name or password is refused", async () => {
    const before = pages.connections();
    for (const url of [
      "http://user:secret@news.test/article",
      "http://user@news.test/article",
    ]) {
      expect(await read(url), url).toEqual({ ok: false, reason: "refused" });
    }
    expect(pages.connections()).toBe(before);
  });

  it("Confirm an internal address typed as the host is refused without a connection or a DNS lookup", async () => {
    const before = pages.connections();
    for (const url of [
      "http://169.254.169.254/",
      "http://169.254.169.254/latest/meta-data/",
      "http://127.0.0.1/",
      "http://127.1/",
      "http://2130706433/",
      "http://0x7f.0.0.1/",
      "http://0177.0.0.1/",
      "http://10.0.0.5/",
      "http://192.168.1.1/",
      "http://172.16.0.9/",
      "http://100.64.0.1/",
      "http://0.0.0.0/",
      "http://[::1]/",
      "http://[fd00:ec2::254]/",
      "http://[fc00::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:a9fe:a9fe]/",
      "https://169.254.169.254/",
      "http://127.0.0.1:80/",
    ]) {
      expect(await read(url), url).toEqual({ ok: false, reason: "refused" });
    }
    expect(pages.connections()).toBe(before);
    expect(dns.calls).toEqual([]);
  });

  it("Confirm a name is refused when any one of its addresses is internal, and nothing connects", async () => {
    const before = pages.connections();
    dns.answers.set("mixed.example", [v4("8.8.8.8"), v4("10.0.0.5")]);
    dns.answers.set("mixed6.example", [v6("2606:4700:4700::1111"), v6("::1")]);
    dns.answers.set("metadata.example", [v4("169.254.169.254")]);
    dns.answers.set("local.example", [v4("127.0.0.1")]);
    dns.answers.set("mapped.example", [v6("::ffff:127.0.0.1")]);
    dns.answers.set("localhost", [v4("127.0.0.1")]);
    for (const host of [
      "mixed.example",
      "mixed6.example",
      "metadata.example",
      "local.example",
      "mapped.example",
      "localhost",
    ]) {
      expect(await read(`http://${host}/`), host).toEqual({
        ok: false,
        reason: "refused",
      });
    }
    expect(pages.connections()).toBe(before);
  });

  it("Confirm a name that doesn't resolve is unreachable", async () => {
    const r = await read("http://nowhere.example/");
    expect(r).toEqual({ ok: false, reason: "unreachable" });
  });

  it("Confirm the host is resolved once, so a second answer can't swap the address after the check", async () => {
    dns.sequences.set("rebind.example", [[v4("8.8.8.8")], [v4("127.0.0.1")]]);
    // The first answer is public, so the read goes to 8.8.8.8 (it may time out
    // or fail here); what matters is the name was looked up once.
    const before = pages.connections();
    await read("http://rebind.example/", { want: "headers" });
    expect(dns.calls.filter((h) => h === "rebind.example")).toHaveLength(1);
    expect(pages.connections()).toBe(before);
  }, 15_000);

  it("Confirm the .test shortcut works only when APP_TEST_PAGES=1 and LINK_TEST_ADDRESS is set, and only for names ending in .test", async () => {
    const before = pages.connections();
    // Without the switch on, a .test name goes through DNS like any other.
    const off = await read(
      "http://news.test/article",
      { want: "html" },
      {
        LINK_TEST_ADDRESS: pages.address,
      },
    );
    expect(off.ok).toBe(false);
    const offToo = await read(
      "http://news.test/article",
      { want: "html" },
      {
        APP_TEST_PAGES: "1",
      },
    );
    expect(offToo.ok).toBe(false);
    // Other names still resolve and are checked even with the shortcut on.
    dns.answers.set("evil.example", [v4("127.0.0.1")]);
    expect(await read("http://evil.example/article")).toEqual({
      ok: false,
      reason: "refused",
    });
    expect(await read("http://127.0.0.1/article")).toEqual({
      ok: false,
      reason: "refused",
    });
    expect(await read("http://news.test.evil.example/article")).toEqual({
      ok: false,
      reason: "unreachable",
    });
    expect(pages.connections()).toBe(before);
    // With both set, a .test name reaches the fake with its own Host header.
    const on = await read("http://news.test/echo", { want: "json" });
    expect(on.ok).toBe(true);
    expect(JSON.parse(on.body.toString()).host).toBe("news.test");
  });

  it("Confirm the shortcut is read from process.env when no env is passed", async () => {
    process.env.APP_TEST_PAGES = "1";
    process.env.LINK_TEST_ADDRESS = pages.address;
    const { readUrl } = await load("@root/server/links/reader.ts");
    const r = await readUrl("http://news.test/article", { want: "html" });
    expect(r.ok).toBe(true);
  });
});

// ---- redirects -----------------------------------------------------------------

describe("Redirects", () => {
  it("Confirm up to 3 redirects are followed and the final address is returned", async () => {
    const r = await read("http://news.test/hop/3");
    expect(r.ok).toBe(true);
    expect(r.url).toBe("http://news.test/hop/0");
    expect(r.body.toString()).toContain("Landed");
  });

  it("Confirm a 4th redirect is refused", async () => {
    expect(await read("http://news.test/hop/4")).toEqual({
      ok: false,
      reason: "refused",
    });
  });

  it("Confirm a redirect to the metadata address, a loopback address, another port or a non-web scheme is refused", async () => {
    for (const path of ["to-metadata", "to-loopback", "to-port", "to-ftp"]) {
      expect(await read(`http://news.test/${path}`), path).toEqual({
        ok: false,
        reason: "refused",
      });
    }
    // Only the first request of each ever reached the fake.
    expect(pages.hits("169.254.169.254/latest/meta-data/")).toBe(0);
  });

  it("Confirm a relative redirect and a redirect to another host are followed", async () => {
    const relative = await read("http://news.test/to-relative");
    expect(relative.ok).toBe(true);
    expect(relative.url).toBe("http://news.test/article");
    const other = await read("http://news.test/to-other");
    expect(other.ok).toBe(true);
    expect(other.url).toBe("http://www.shop.test/item");
    expect(pages.hits("www.shop.test/item")).toBeGreaterThan(0);
  });

  it("Confirm onRedirect can stop at a redirect and return the Location", async () => {
    const seen: string[] = [];
    const r = await read("http://news.test/to-login", {
      want: "headers",
      onRedirect: (location: URL) => {
        seen.push(location.href);
        return "stop";
      },
    });
    expect(seen).toEqual(["http://news.test/login?next=/doc"]);
    expect(r.ok).toBe(true);
    expect(r.status).toBe(302);
    expect(r.url).toBe("http://news.test/login?next=/doc");
  });
});

// ---- time, size and type ---------------------------------------------------------

describe("How much HQ reads", () => {
  it("Confirm a page that never answers times out after about 5 seconds", async () => {
    const started = Date.now();
    const r = await read("http://news.test/slow");
    expect(r).toEqual({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeGreaterThan(4500);
    expect(Date.now() - started).toBeLessThan(8000);
  }, 15_000);

  it("Confirm 5 seconds covers the whole read, so a page that drips its body forever times out", async () => {
    const started = Date.now();
    const r = await read("http://news.test/drip");
    expect(r).toEqual({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(8000);
  }, 15_000);

  it("Confirm an html page over the cap is cut at the cap and still read, whether it declares its size or streams", async () => {
    for (const path of ["big-length", "big-stream"]) {
      const r = await read(`http://news.test/${path}`);
      expect(r.ok, path).toBe(true);
      expect(r.body.length, path).toBeGreaterThan(0);
      expect(r.body.length, path).toBeLessThanOrEqual(1_048_576);
      expect(r.body.toString("utf8", 0, 200), path).toContain("Big page");
    }
  });

  it("Confirm the cap can be set, and an image or json over it is too large (declared or streamed)", async () => {
    const small = await read("http://news.test/big-length", {
      want: "html",
      maxBytes: 1000,
    });
    expect(small.ok).toBe(true);
    expect(small.body.length).toBeLessThanOrEqual(1000);
    for (const path of ["img/big.png", "img/big-stream.png"]) {
      expect(
        await read(`http://news.test/${path}`, {
          want: "image",
          maxBytes: 2 * 1024 * 1024,
        }),
        path,
      ).toEqual({ ok: false, reason: "too-large" });
    }
    expect(
      await read("http://news.test/typed?type=application/json", {
        want: "json",
        maxBytes: 10,
      }),
    ).toEqual({ ok: false, reason: "too-large" });
  });

  it("Confirm html accepts text/html and application/xhtml+xml and nothing else", async () => {
    expect((await read("http://news.test/article")).ok).toBe(true);
    expect((await read("http://news.test/xhtml")).ok).toBe(true);
    for (const path of ["text", "json", "img/card.png"]) {
      expect(await read(`http://news.test/${path}`), path).toEqual({
        ok: false,
        reason: "wrong-type",
      });
    }
  });

  it("Confirm image accepts png, jpeg, gif, webp, avif and x-icon but never svg or html", async () => {
    for (const type of [
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/avif",
      "image/x-icon",
    ]) {
      const r = await read(
        `http://news.test/typed?type=${encodeURIComponent(type)}`,
        { want: "image" },
      );
      expect(r.ok, type).toBe(true);
      expect(r.contentType, type).toContain(type);
      expect(r.body.length, type).toBeGreaterThan(0);
    }
    for (const path of ["img/vector.svg", "img/page.png"]) {
      expect(
        await read(`http://news.test/${path}`, { want: "image" }),
        path,
      ).toEqual({ ok: false, reason: "wrong-type" });
    }
  });

  it("Confirm json accepts application/json only", async () => {
    const ok = await read("http://news.test/json", { want: "json" });
    expect(ok.ok).toBe(true);
    expect(JSON.parse(ok.body.toString())).toEqual({ ok: true });
    expect(await read("http://news.test/article", { want: "json" })).toEqual({
      ok: false,
      reason: "wrong-type",
    });
  });

  it("Confirm a page that isn't a success is a status failure for html, image and json", async () => {
    expect(await read("http://news.test/status/404")).toEqual({
      ok: false,
      reason: "status",
      status: 404,
    });
    expect(await read("http://news.test/status/500", { want: "json" })).toEqual(
      {
        ok: false,
        reason: "status",
        status: 500,
      },
    );
    expect(
      await read("http://news.test/status/403", { want: "image" }),
    ).toEqual({
      ok: false,
      reason: "status",
      status: 403,
    });
  });

  it("Confirm headers reads only the status and headers: no body, whatever the status, and a page that never ends still answers at once", async () => {
    const started = Date.now();
    const endless = await read("http://news.test/forever", { want: "headers" });
    expect(endless.ok).toBe(true);
    expect(endless.status).toBe(200);
    expect(endless.contentType).toContain("text/html");
    expect(endless.body.length).toBe(0);
    expect(Date.now() - started).toBeLessThan(3000);
    for (const code of [401, 403, 404, 410, 500]) {
      const r = await read(`http://news.test/status/${code}`, {
        want: "headers",
      });
      expect(r.ok, String(code)).toBe(true);
      expect(r.status).toBe(code);
      expect(r.body.length).toBe(0);
    }
  });
});

// ---- no credentials -----------------------------------------------------------------

describe("What a read sends", () => {
  it("Confirm a read carries no cookies or credentials, and the Host header is the page's own", async () => {
    const r = await read("http://news.test/echo", {
      want: "json",
    });
    expect(r.ok).toBe(true);
    const sent = JSON.parse(r.body.toString());
    expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toEqual(
      expect.arrayContaining(["cookie"]),
    );
    expect(sent.cookie).toBeUndefined();
    expect(sent.authorization).toBeUndefined();
    expect(sent["proxy-authorization"]).toBeUndefined();
    expect(sent.host).toBe("news.test");
  });
});

// ---- the preview ----------------------------------------------------------------------

async function preview(url: string, env = seam()) {
  const { readLinkPreview } = await load("@root/server/links/preview.ts");
  return readLinkPreview(url, env);
}

describe("Reading a page's preview", () => {
  it("Confirm the site, title, description, image and icon come from the page's social tags and nothing else is kept", async () => {
    const p = await preview("http://news.test/article");
    expect(p).toEqual({
      url: "http://news.test/article",
      kind: "page",
      site: "The Daily Chronicle",
      title: "Spring Food Drive Wrap-up",
      description:
        "Chapters collected 4,000 pounds of food across the county this spring.",
      imageUrl: "http://news.test/img/card.png",
      iconUrl: "http://news.test/favicon.png",
      imageWidth: 1200,
      imageHeight: 630,
      video: false,
    });
    const kept = JSON.stringify(p);
    expect(kept).not.toContain("never-keep-this");
  });

  it("Confirm the title falls back to the page's title tag, the description to the meta description, and the site to the host without www", async () => {
    const p = await preview("http://news.test/fallback");
    expect(p).toMatchObject({
      site: "news.test",
      title: "Plain Title",
      description: "Meta desc",
      imageUrl: null,
    });
    const shop = await preview("http://www.shop.test/item");
    expect(shop).toMatchObject({
      site: "shop.test",
      title: "Blue mug",
      description: null,
    });
  });

  it("Confirm twitter tags are used when there are no og tags", async () => {
    expect(await preview("http://news.test/twitter")).toMatchObject({
      title: "Tweeted title",
      description: "Tweeted description",
      imageUrl: "http://news.test/img/card.png",
    });
  });

  it("Confirm the preview is for the final address after a redirect", async () => {
    const p = await preview("http://news.test/to-relative");
    expect(p).toMatchObject({ title: "Spring Food Drive Wrap-up" });
    expect(p.imageUrl).toBe("http://news.test/img/card.png");
  });

  it("Confirm a title's HTML entities are decoded into plain text", async () => {
    expect(await preview("http://news.test/entities")).toMatchObject({
      title: "Tom & Jerry",
    });
  });

  it("Confirm an image that isn't http or https is dropped, and a video page says so", async () => {
    expect(await preview("http://news.test/bad-image")).toMatchObject({
      title: "Bad image",
      imageUrl: null,
    });
    expect(await preview("http://news.test/video")).toMatchObject({
      video: true,
      imageUrl: "http://news.test/img/card.png",
    });
  });

  it("Confirm a page with no title gives no preview", async () => {
    expect(await preview("http://news.test/notitle")).toBeNull();
  });

  it("Confirm nothing is shown for a page that fails, is slow, isn't html or is internal", async () => {
    for (const url of [
      "http://news.test/status/404",
      "http://news.test/status/500",
      "http://news.test/json",
      "http://news.test/text",
      "http://news.test/to-metadata",
      "http://169.254.169.254/",
      "http://127.0.0.1/",
      "http://news.test:8080/article",
      "ftp://news.test/article",
      "http://nowhere.example/",
    ]) {
      expect(await preview(url), url).toBeNull();
    }
  });

  it("Confirm a slow page gives no preview", async () => {
    expect(await preview("http://news.test/slow")).toBeNull();
  }, 15_000);

  it("Confirm a very big page still gives its preview from the part read", async () => {
    expect(await preview("http://news.test/big-stream")).toMatchObject({
      title: "Big page",
    });
  });
});

describe("X posts", () => {
  it.each([
    "https://x.com/jack/status/1001",
    "https://twitter.com/jack/status/1001",
    "https://www.x.com/jack/status/1001",
  ])("Confirm %s is read through X's oEmbed", async (url) => {
    const before = pages.oembedQueries.length;
    const p = await preview(url);
    expect(p).not.toBeNull();
    expect(p.kind).toBe("x-post");
    expect(p.site).toBe("X");
    expect(p.author.name).toBe("Jack Dorsey");
    expect(p.author.handle.replace(/^@/, "")).toBe("jack");
    const words = `${p.title} ${p.description}`;
    expect(words).toContain("just setting up my chapter &");
    expect(words).toContain("pic.twitter.com/x");
    // Only the text is kept, never the oEmbed's markup or script.
    expect(JSON.stringify(p)).not.toMatch(
      /<script|<blockquote|platform\.twitter/,
    );
    expect(pages.oembedQueries.length).toBe(before + 1);
    expect(pages.oembedQueries.at(-1)).toContain("/status/1001");
  });

  it("Confirm a post oEmbed can't read falls back to the page, and with no page there is no card", async () => {
    const before = pages.oembedQueries.length;
    expect(await preview("https://x.com/jack/status/1002")).toBeNull();
    expect(pages.oembedQueries.length).toBe(before + 1);
  });

  it("Confirm a link to a profile or another path on X isn't asked of oEmbed", async () => {
    const before = pages.oembedQueries.length;
    expect(await preview("https://x.com/jack")).toBeNull();
    expect(await preview("https://x.com/jack/likes")).toBeNull();
    expect(pages.oembedQueries.length).toBe(before);
  });
});

// ---- does a link open for anyone ---------------------------------------------------------

describe("Checking that a link opens for anyone", () => {
  async function opens(url: string) {
    const { checkLinkOpens } = await load("@root/server/links/check.ts");
    return checkLinkOpens(url, seam());
  }

  it("Confirm a page that answers 2xx is public, and a page that never ends is still answered from its headers", async () => {
    expect(await opens("http://news.test/doc")).toBe("public");
    expect(await opens("http://news.test/forever")).toBe("public");
    expect(await opens("http://news.test/text")).toBe("public");
  });

  it("Confirm 401 and 403 are a sign-in wall", async () => {
    expect(await opens("http://news.test/status/401")).toBe("sign-in");
    expect(await opens("http://news.test/status/403")).toBe("sign-in");
  });

  it("Confirm a redirect to a sign-in page is a sign-in wall, whichever sign-in address it is", async () => {
    for (const path of [
      "to-login",
      "to-signin",
      "to-servicelogin",
      "to-google",
      "to-microsoft",
    ]) {
      expect(await opens(`http://news.test/${path}`), path).toBe("sign-in");
    }
  });

  it("Confirm 404 and 410 are not found", async () => {
    expect(await opens("http://news.test/status/404")).toBe("not-found");
    expect(await opens("http://news.test/status/410")).toBe("not-found");
  });

  it("Confirm a server error, a refused address, a name that doesn't resolve, a bad scheme and a slow page are unreachable", async () => {
    for (const url of [
      "http://news.test/status/500",
      "http://news.test/status/503",
      "http://169.254.169.254/",
      "http://127.0.0.1/",
      "http://news.test/to-metadata",
      "http://nowhere.example/",
      "ftp://news.test/file",
    ]) {
      expect(await opens(url), url).toBe("unreachable");
    }
    expect(pages.connections()).toBeGreaterThan(0);
  });

  it("Confirm a slow page is unreachable", async () => {
    expect(await opens("http://news.test/slow")).toBe("unreachable");
  }, 15_000);
});

// ---- production -----------------------------------------------------------------------------

describe("Production start-up", () => {
  it("Confirm HQ won't start in production with LINK_TEST_ADDRESS set", async () => {
    const { checkTestSettings } = await load(
      "@root/server/features/startup.ts",
    );
    const required = Object.fromEntries(
      [
        "DATABASE_URL",
        "DATABASE_URL_UNPOOLED",
        "BETTER_AUTH_SECRET",
        "BETTER_AUTH_URL",
        "NEON_API_KEY",
        "NEON_PROJECT_ID",
        "QSTASH_URL",
        "QSTASH_TOKEN",
        "QSTASH_CURRENT_SIGNING_KEY",
        "QSTASH_NEXT_SIGNING_KEY",
      ].map((n) => [n, "value"]),
    );
    expect(() =>
      checkTestSettings({ VERCEL_ENV: "production", ...required }),
    ).not.toThrow();
    expect(() =>
      checkTestSettings({
        VERCEL_ENV: "production",
        ...required,
        LINK_TEST_ADDRESS: "127.0.0.1:3107",
      }),
    ).toThrow(/LINK_TEST_ADDRESS/);
    expect(() =>
      checkTestSettings({ LINK_TEST_ADDRESS: "127.0.0.1:3107" }),
    ).not.toThrow();
  });
});
