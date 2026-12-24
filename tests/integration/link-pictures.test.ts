import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { requestUpload } from "@/server/actions/files.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  featureSwitches,
  linkPreviews,
  members,
  storedFiles,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  PICTURES_MAX_BYTES,
  sweepLinkPictures,
} from "@/server/links/pictures.ts";
import type { LinkPreview } from "@/server/links/preview.ts";
import { previewImage, previewLink } from "@/server/links/previews.ts";
import { runDailyStorageCheck } from "@/server/storage/check.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { listStoredFiles } from "@/server/storage/listing.ts";
import {
  PNG,
  startLinkPages,
  type LinkPages,
} from "../acceptance/link-test-pages.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";

// A link preview's picture is read from the other site once and kept, and how
// often HQ reads pictures has a limit.

const PAGE = "http://news.test/article";
const CARD = "news.test/img/card.png";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let pages: LinkPages;
let t: Awaited<ReturnType<typeof createTestDb>>;
let fake: ReturnType<typeof createFakeR2>;
let saved: string | undefined;
let me: string;

beforeAll(async () => {
  pages = await startLinkPages();
});
afterAll(() => pages.close());

async function member() {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Test" })
    .returning();
  return m!.id;
}

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
  pinClock(new Date("2027-02-10T20:00:00Z"));
  fake = createFakeR2({ now });
  setStorage(fake.storage);
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "events", state: "everyone" });
  clearSwitchCache();
  me = await member();
  await previewLink(t.db, { memberId: me }, { url: PAGE });
});

afterEach(async () => {
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  delete process.env.APP_TEST_PAGES;
  delete process.env.LINK_TEST_ADDRESS;
  resetStorage();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

const later = (ms: number) => pinClock(new Date(now().getTime() + ms));

/** A kept preview whose picture is at this address. */
async function previewWith(imageUrl: string) {
  const [row] = await t.db
    .select()
    .from(linkPreviews)
    .where(eq(linkPreviews.url, PAGE));
  const url = `http://news.test/page?${encodeURIComponent(imageUrl)}`;
  await t.db.insert(linkPreviews).values({
    url,
    preview: { ...(row!.preview as LinkPreview), url, imageUrl },
  });
  return url;
}

it("reads a picture once for everyone, and shows HQ's copy after that", async () => {
  const before = pages.hits(CARD);
  const first = await previewImage(t.db, me, PAGE, "image");
  expect(first!.contentType).toBe("image/png");
  expect(Buffer.from(first!.body)).toEqual(PNG);
  const again = await previewImage(t.db, await member(), PAGE, "image");
  expect(again!.contentType).toBe("image/png");
  expect(Buffer.from(again!.body)).toEqual(PNG);
  expect(pages.hits(CARD)).toBe(before + 1);

  later(8 * DAY);
  expect(await previewImage(t.db, me, PAGE, "image")).not.toBeNull();
  expect(pages.hits(CARD)).toBe(before + 2);
  expect(fake.keys()).toHaveLength(1);
});

it("stops reading a picture that won't load after 3 tries in an hour", async () => {
  const url = await previewWith("http://news.test/img/page.png");
  const key = "news.test/img/page.png";
  const before = pages.hits(key);
  for (let i = 0; i < 6; i++) {
    expect(await previewImage(t.db, me, url, "image")).toBeNull();
  }
  expect(pages.hits(key)).toBe(before + 3);
  later(HOUR + 1000);
  await previewImage(t.db, me, url, "image");
  expect(pages.hits(key)).toBe(before + 4);
});

it("limits how many pictures one member makes HQ read, and still shows them the ones it has", async () => {
  await previewImage(t.db, me, PAGE, "image");
  const before = pages.hits(CARD);
  let url = "";
  for (let i = 0; i < 60; i++) {
    url = await previewWith(`http://${CARD}?n=${i}`);
    await previewImage(t.db, me, url, "image");
  }
  // The first test picture took one of the 60.
  expect(pages.hits(CARD)).toBe(before + 59);
  expect(await previewImage(t.db, me, PAGE, "image")).not.toBeNull();
  // Someone else still can read the one that was left.
  expect(await previewImage(t.db, me, url, "image")).toBeNull();
  expect(await previewImage(t.db, await member(), url, "image")).not.toBeNull();
});

it("keeps showing the old copy once the other site stops answering", async () => {
  await previewImage(t.db, me, PAGE, "image");
  later(8 * DAY);
  process.env.LINK_TEST_ADDRESS = "127.0.0.1:1";
  const picture = await previewImage(t.db, me, PAGE, "image");
  expect(Buffer.from(picture!.body)).toEqual(PNG);
});

it("keeps pictures up to all they may take up together, and shows the next one without keeping it", async () => {
  await t.db.insert(storedFiles).values({
    key: "link-pictures/others",
    bucket: "hq-test-private",
    kind: "link-picture",
    // Room for one more, and no more than that.
    size: PICTURES_MAX_BYTES - PNG.length,
    contentType: "image/png",
    confirmedAt: now(),
    belongsToType: "link-preview",
    belongsToId: PAGE,
  });
  const next = await previewWith(`http://${CARD}?next`);
  for (const page of [PAGE, next]) {
    const picture = await previewImage(t.db, me, page, "image");
    expect(Buffer.from(picture!.body)).toEqual(PNG);
    // The first is kept, and still the only one after the second.
    expect(fake.keys(), page).toHaveLength(1);
    expect(await t.db.select().from(storedFiles), page).toHaveLength(2);
  }
});

it("records each picture in Stored files, deletes it a month after it was last read, and reads it again if it's opened later", async () => {
  await previewImage(t.db, me, PAGE, "image");
  expect(await runDailyStorageCheck(t.db)).toEqual({ unrecorded: [] });
  const { files } = await listStoredFiles(t.db);
  expect(files).toMatchObject([
    {
      kind: "link-picture",
      belongsTo: { label: "news.test" },
      status: "in-use",
    },
  ]);

  later(29 * DAY);
  expect(await sweepLinkPictures(t.db)).toEqual({ deleted: 0 });
  later(2 * DAY);
  expect(await sweepLinkPictures(t.db)).toEqual({ deleted: 1 });
  expect(fake.keys()).toEqual([]);

  expect(await previewImage(t.db, me, PAGE, "image")).not.toBeNull();
  const rows = await t.db.select().from(storedFiles);
  expect(rows).toMatchObject([{ deletedAt: null, deleteReason: null }]);
  expect(fake.keys()).toHaveLength(1);
});

it("lets nobody upload one", async () => {
  expect(
    await requestUpload(
      t.db,
      { memberId: me },
      {
        kind: "link-picture",
        contentType: "image/png",
        size: 10,
        belongsToType: "link-preview",
        belongsToId: me,
      },
    ),
  ).toMatchObject({ ok: false, error: "invalid-input" });
});
