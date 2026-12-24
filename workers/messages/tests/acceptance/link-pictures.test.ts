// A link card's picture: what counts as one, where members' browsers get it
// from, and what's left 90 days on. Every site is made up, at `fetch`.
import { reset, runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  chapter,
  connect,
  inObject,
  person,
  request,
  SERVICE,
} from "./service.ts";
import { end, newChat, startClock } from "./helpers.ts";
import { cardIn, fakeWeb, readLink, sendLink } from "./linking.ts";

const DAY = 24 * 60 * 60_000;
const MB = 1024 * 1024;

let web: ReturnType<typeof fakeWeb>;

beforeEach(async () => {
  await reset();
  web = fakeWeb();
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

async function two() {
  const started = startClock();
  const [ana, ben] = [person("Ana Ruiz"), person("Ben Ito")];
  const chatId = await newChat([ana, ben]);
  return {
    started,
    ana,
    ben,
    chatId,
    a: await connect(ana),
    b: await connect(ben),
  };
}

// ---- Made-up pictures, with the sizes written where each kind keeps them ----

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const be = (n: number, bytes: number) =>
  Array.from({ length: bytes }, (_, i) => (n >> (8 * (bytes - 1 - i))) & 255);
const le = (n: number, bytes: number) => be(n, bytes).reverse();

const png = (width: number, height: number) =>
  new Uint8Array([
    0x89,
    ...ascii("PNG\r\n"),
    0x1a,
    0x0a,
    ...be(13, 4),
    ...ascii("IHDR"),
    ...be(width, 4),
    ...be(height, 4),
    8,
    2,
    0,
    0,
    0,
    ...be(0, 4),
    ...be(0, 4),
    ...ascii("IEND"),
    ...be(0, 4),
  ]);

const jpeg = (width: number, height: number) =>
  new Uint8Array([
    0xff,
    0xd8,
    // A leading block to step over, as cameras and editors write one.
    0xff,
    0xe0,
    ...be(16, 2),
    ...ascii("JFIF\0"),
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
    0xff,
    0xc0,
    ...be(17, 2),
    8,
    ...be(height, 2),
    ...be(width, 2),
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
    0xff,
    0xd9,
  ]);

const webpOf = (chunk: string, data: number[]) =>
  new Uint8Array([
    ...ascii("RIFF"),
    ...le(12 + data.length, 4),
    ...ascii("WEBP"),
    ...ascii(chunk),
    ...le(data.length, 4),
    ...data,
  ]);
const webpExtended = (width: number, height: number) =>
  webpOf("VP8X", [0, 0, 0, 0, ...le(width - 1, 3), ...le(height - 1, 3)]);
const webpLossy = (width: number, height: number) =>
  webpOf("VP8 ", [
    0x30,
    1,
    0,
    0x9d,
    0x01,
    0x2a,
    ...le(width, 2),
    ...le(height, 2),
  ]);
const webpLossless = (width: number, height: number) =>
  webpOf("VP8L", [0x2f, ...le((width - 1) | ((height - 1) << 14), 4)]);

let pages = 0;
/** A page whose picture is these bytes, called this by the site. */
function pictured(bytes: Uint8Array, type = "image/png", tags = "") {
  const n = (pages += 1);
  const picture = `https://images.example.org/${n}`;
  web.at(
    picture,
    () => new Response(bytes, { headers: { "content-type": type } }),
  );
  const page = web.titled(
    `https://news.example.org/${n}`,
    "Pictured",
    `<meta property="og:image" content="${picture}">${tags}`,
  );
  return { page, picture };
}

const padded = (bytes: Uint8Array, length: number) => {
  const whole = new Uint8Array(length);
  whole.set(bytes);
  return whole;
};

it("Confirm a JPEG, PNG or WebP picture is shown with its real size, from an address on the service", async () => {
  const { a, b, chatId, started } = await two();
  const kinds: [string, Uint8Array, string][] = [
    ["a PNG", png(1200, 630), "image/png"],
    ["a JPEG", jpeg(800, 800), "image/jpeg"],
    ["an extended WebP", webpExtended(1280, 720), "image/webp"],
    ["a lossy WebP", webpLossy(640, 360), "image/webp"],
    ["a lossless WebP", webpLossless(150, 90), "image/webp"],
  ];
  const sizes = [
    [1200, 630],
    [800, 800],
    [1280, 720],
    [640, 360],
    [150, 90],
  ];
  for (const [i, [what, bytes, type]] of kinds.entries()) {
    // What the page claims about its size isn't believed.
    const { page, picture } = pictured(
      bytes,
      type,
      '<meta property="og:image:width" content="9"><meta property="og:image:height" content="9">',
    );
    const read = await readLink(a, page);
    const [width, height] = sizes[i]!;
    expect(read?.picture, what).toMatchObject({ width, height });

    const id = await sendLink(a, chatId, page);
    const shown = (await cardIn(b, chatId, id))!;
    if (shown.kind !== "link" || !shown.picture) throw new Error(what);
    expect(shown.picture).toMatchObject({ width, height });
    expect(shown.picture.until, what).toBeGreaterThan(started);
    const address = new URL(shown.picture.address, SERVICE);
    expect(address.host, what).toBe(new URL(SERVICE).host);
    const served = await request("GET", address.pathname + address.search);
    expect(served.status, what).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer()), what).toEqual(bytes);

    expect(web.visitsTo(picture), what).toBe(1);
  }
  for (const visit of web.visits) expect(visit.redirect).toBe("manual");
});

it("Confirm a picture over 2 MB, or whose bytes aren't a JPEG, PNG or WebP, leaves a card without one", async () => {
  const { a } = await two();
  const under = pictured(padded(png(400, 300), 2 * MB - 100));
  expect((await readLink(a, under.page))?.picture).toMatchObject({
    width: 400,
    height: 300,
  });

  const cases: [string, Uint8Array, string][] = [
    ["over 2 MB", padded(png(400, 300), 2 * MB + 1), "image/png"],
    [
      "a web page called a picture",
      new TextEncoder().encode("<html><title>No</title></html>"),
      "image/png",
    ],
    [
      "a GIF",
      new Uint8Array([...ascii("GIF89a"), 10, 0, 10, 0, 0, 0, 0]),
      "image/gif",
    ],
    [
      "a drawing",
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      "image/svg+xml",
    ],
  ];
  for (const [what, bytes, type] of cases) {
    const { page } = pictured(bytes, type);
    expect(await readLink(a, page), what).toMatchObject({
      title: "Pictured",
      picture: null,
    });
  }
});

it("Confirm a picture that sends the service on to a private address is never fetched from there", async () => {
  const { a } = await two();
  const picture = web.redirect(
    "https://images.example.org/away",
    "http://169.254.169.254/latest/meta-data/",
  );
  const page = web.titled(
    "https://news.example.org/away",
    "Pictured",
    `<meta property="og:image" content="${picture}">`,
  );
  expect(await readLink(a, page)).toMatchObject({ picture: null });
  expect(web.urls()).toEqual([page, picture]);
});

/** Moves the clock here and runs whatever has come due by then. */
async function runTo(time: number) {
  vi.setSystemTime(time);
  for (let i = 0; i < 200; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > time) return;
    await runDurableObjectAlarm(chapter());
  }
}

it("Confirm the picture is erased 90 days on and the card stays without it", async () => {
  const { a, ben, chatId, started } = await two();
  const { page } = pictured(png(1200, 630));
  await readLink(a, page);
  const id = await sendLink(a, chatId, page);
  const kept = async () => (await env.FILES.list()).objects.length;

  await runTo(started + 89 * DAY);
  expect(await cardIn(await connect(ben), chatId, id)).toMatchObject({
    picture: { width: 1200, height: 630 },
  });
  expect(await kept()).toBe(1);

  await runTo(started + 91 * DAY);
  expect(await cardIn(await connect(ben), chatId, id)).toMatchObject({
    title: "Pictured",
    address: page,
    picture: null,
  });
  await vi.waitFor(async () => expect(await kept()).toBe(0));
});
