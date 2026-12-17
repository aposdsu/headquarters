// Acceptance tests for the link preview actions: who may ask, the cache and the
// rate limit. Vitest + PGlite. Reading a page safely is in link-reading.test.ts;
// the pasted-link screens and the image route are in link-previews.spec.ts.
//
// The public surface these tests build to (written before any code):
//   server/links/previews.ts
//     previewLink(db, actor, { url }) -> ActionResult<LinkPreview | null>
//       not-signed-in without an actor; not-found while the "events" switch is off;
//       each URL's result is cached in the new table link_previews (7 days; a failure for
//       1 hour) and a cache hit never fetches; each member gets 20 fetches (cache misses)
//       in 10 minutes, beyond which it answers ok with null without fetching.
//     checkFileLink(db, actor, { url }) -> ActionResult<"public" | "sign-in" | "not-found" | "unreachable">
//       the link check for a shared file; its fetches count against the same limit.
//   The pages come from process.env APP_TEST_PAGES and LINK_TEST_ADDRESS (the test seam
//   described in link-reading.test.ts); times come from server/clock.ts.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

import * as DRIZZLE from "drizzle-orm";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier.slice("@root/".length));
}

const START = new Date("2027-02-10T20:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let pages: LinkPages;
const open: { close: () => Promise<void> }[] = [];
let savedSwitches: string | undefined;

beforeAll(async () => {
  pages = await startLinkPages();
});
afterAll(async () => {
  await pages.close();
});
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  delete process.env.APP_TEST_PAGES;
  delete process.env.LINK_TEST_ADDRESS;
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(START);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  await db
    .insert(s.featureSwitches)
    .values({ name: "events", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  let n = 0;
  const member = async () => {
    const [m] = await db
      .insert(s.members)
      .values({
        firstName: "Test",
        lastName: `Person${++n}`,
        email: `person${n}@example.test`,
      })
      .returning();
    return { memberId: m.id as string };
  };
  const actions = await load("@root/server/links/previews.ts");
  return {
    db,
    s,
    member,
    advance: (ms: number) =>
      clock.pinClock(new Date(clock.now().getTime() + ms)),
    preview: (actor: unknown, url: string) =>
      actions.previewLink(db, actor, { url }),
    check: (actor: unknown, url: string) =>
      actions.checkFileLink(db, actor, { url }),
  };
}

const ARTICLE = "http://news.test/article";

describe("Who may ask for a preview", () => {
  it("Confirm nobody signed in gets a preview or a link check, and nothing is fetched", async () => {
    const w = await world();
    expect(await w.preview(null, ARTICLE)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.check(null, ARTICLE)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(pages.hits("news.test/article")).toBe(0);
  });

  it("Confirm a member gets the page's card as the action's data", async () => {
    const w = await world();
    const me = await w.member();
    const r = await w.preview(me, ARTICLE);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toMatchObject({
      url: ARTICLE,
      kind: "page",
      site: "The Daily Chronicle",
      title: "Spring Food Drive Wrap-up",
    });
  });

  it("Confirm a link that gives no card is ok with null, not an error", async () => {
    const w = await world();
    const me = await w.member();
    expect(await w.preview(me, "http://news.test/notitle")).toEqual({
      ok: true,
      data: null,
    });
    expect(await w.preview(me, "http://127.0.0.1/")).toEqual({
      ok: true,
      data: null,
    });
    expect(await w.preview(me, "http://169.254.169.254/")).toEqual({
      ok: true,
      data: null,
    });
  });

  it("Confirm both actions answer not found while the events switch is off", async () => {
    const w = await world();
    const me = await w.member();
    const before = pages.hits("news.test/article");
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(DRIZZLE.eq(w.s.featureSwitches.name, "events"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await w.preview(me, ARTICLE)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.check(me, ARTICLE)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(pages.hits("news.test/article")).toBe(before);
  });
});

describe("The preview cache", () => {
  it("Confirm a link already read is answered from the cache, for any member, without fetching again", async () => {
    const w = await world();
    const [a, b] = [await w.member(), await w.member()];
    const url = `${ARTICLE}?cache=1`;
    const before = pages.hits("news.test/article");
    const first = await w.preview(a, url);
    const again = await w.preview(a, url);
    const other = await w.preview(b, url);
    expect(pages.hits("news.test/article")).toBe(before + 1);
    expect(again).toEqual(first);
    expect(other).toEqual(first);
    const rows = await w.db.execute(
      DRIZZLE.sql`select count(*)::int as n from link_previews`,
    );
    expect((rows.rows ?? rows)[0].n).toBeGreaterThan(0);
  });

  it("Confirm a good result is kept for 7 days and read again after that", async () => {
    const w = await world();
    const me = await w.member();
    const url = `${ARTICLE}?days=1`;
    const before = pages.hits("news.test/article");
    await w.preview(me, url);
    w.advance(6 * DAY);
    await w.preview(me, url);
    expect(pages.hits("news.test/article")).toBe(before + 1);
    w.advance(2 * DAY);
    const later = await w.preview(me, url);
    expect(pages.hits("news.test/article")).toBe(before + 2);
    expect(later.ok).toBe(true);
  });

  it("Confirm a failure is kept for 1 hour and tried again after that", async () => {
    const w = await world();
    const me = await w.member();
    const url = "http://news.test/notitle?hour=1";
    const before = pages.hits("news.test/notitle");
    expect(await w.preview(me, url)).toEqual({ ok: true, data: null });
    w.advance(50 * MINUTE);
    await w.preview(me, url);
    expect(pages.hits("news.test/notitle")).toBe(before + 1);
    w.advance(20 * MINUTE);
    await w.preview(me, url);
    expect(pages.hits("news.test/notitle")).toBe(before + 2);
  });
});

describe("The rate limit", () => {
  const page = (n: number) => `http://news.test/p/${n}`;

  it("Confirm a member's 21st fetch in 10 minutes answers ok with null and fetches nothing", async () => {
    const w = await world();
    const me = await w.member();
    for (let i = 1; i <= 20; i++) {
      const r = await w.preview(me, page(i));
      expect(r.ok && r.data?.title, `link ${i}`).toBe(`Page ${i}`);
    }
    const before = pages.hits("news.test/p/21");
    expect(await w.preview(me, page(21))).toEqual({ ok: true, data: null });
    expect(pages.hits("news.test/p/21")).toBe(before);
  });

  it("Confirm links already cached don't count, so the 21st link is still shown when it was read before", async () => {
    const w = await world();
    const me = await w.member();
    const other = await w.member();
    await w.preview(other, page(100));
    for (let i = 1; i <= 20; i++) await w.preview(me, page(i));
    expect(await w.preview(me, page(100))).toMatchObject({
      ok: true,
      data: { title: "Page 100" },
    });
    expect(await w.preview(me, page(1))).toMatchObject({
      ok: true,
      data: { title: "Page 1" },
    });
  });

  it("Confirm the limit is per member and opens again after 10 minutes", async () => {
    const w = await world();
    const me = await w.member();
    const other = await w.member();
    for (let i = 1; i <= 20; i++) await w.preview(me, page(200 + i));
    expect(await w.preview(me, page(300))).toEqual({ ok: true, data: null });
    expect(await w.preview(other, page(301))).toMatchObject({
      ok: true,
      data: { title: "Page 301" },
    });
    w.advance(11 * MINUTE);
    expect(await w.preview(me, page(302))).toMatchObject({
      ok: true,
      data: { title: "Page 302" },
    });
  });

  it("Confirm the file link check shares the same limit", async () => {
    const w = await world();
    const me = await w.member();
    for (let i = 1; i <= 10; i++)
      await w.check(me, `http://news.test/status/200?n=${i}`);
    for (let i = 1; i <= 10; i++) await w.preview(me, page(400 + i));
    const before = pages.hits("news.test/p/411");
    expect(await w.preview(me, page(411))).toEqual({ ok: true, data: null });
    expect(pages.hits("news.test/p/411")).toBe(before);
    const checked = pages.hits("news.test/doc");
    await w.check(me, "http://news.test/doc");
    expect(pages.hits("news.test/doc")).toBe(checked);
  });
});

describe("The file link check", () => {
  it("Confirm it answers whether the link opens for anyone", async () => {
    const w = await world();
    const me = await w.member();
    const answer = async (url: string) => (await w.check(me, url)).data;
    expect(await answer("http://news.test/doc")).toBe("public");
    expect(await answer("http://news.test/status/403")).toBe("sign-in");
    expect(await answer("http://news.test/to-login")).toBe("sign-in");
    expect(await answer("http://news.test/status/404")).toBe("not-found");
    expect(await answer("http://news.test/status/500")).toBe("unreachable");
    expect(await answer("http://127.0.0.1/")).toBe("unreachable");
  });
});
