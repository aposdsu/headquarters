import { reset, runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Command } from "../../../../lib/messages/contract.ts";
import { deletion, done, editTo, refused } from "../acceptance/changing.ts";
import { end, MINUTE, newChat, startClock } from "../acceptance/helpers.ts";
import { cardIn, fakeWeb, readLink, sendLink } from "../acceptance/linking.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  uuid,
} from "../acceptance/service.ts";

// What becomes of a card's picture, and of a card that was taken off.

const PAGE = "https://news.example.org/a";
const PICTURE = "https://images.example.org/a.png";
const PNG = new Uint8Array(200);
PNG.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
new DataView(PNG.buffer).setUint32(16, 1200);
new DataView(PNG.buffer).setUint32(20, 630);

let web: ReturnType<typeof fakeWeb>;

beforeEach(async () => {
  await reset();
  web = fakeWeb();
  web.titled(
    PAGE,
    "Pictured",
    `<meta property="og:image" content="${PICTURE}">`,
  );
  web.at(PICTURE, () => new Response(PNG));
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

async function start() {
  startClock();
  const ana = person("Ana Ruiz");
  const chatId = await newChat([ana, person("Ben Ito")]);
  // The day's count of the bucket goes first. The clock is over a day ahead of
  // the bucket's own, so it would take a picture kept now for an old leftover.
  await pass(0);
  return { ana, chatId, tab: await connect(ana) };
}

/** Moves the clock on and does whatever has come due by then. */
async function pass(ms: number) {
  const time = Date.now() + ms;
  vi.setSystemTime(time);
  for (let i = 0; i < 20; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > time) return;
    await runDurableObjectAlarm(chapter());
  }
}
const kept = async () => (await env.FILES.list()).objects.length;
const space = () =>
  inObject(
    (state) =>
      state.storage.sql.exec<{ bytes: number }>("SELECT bytes FROM space").one()
        .bytes,
  );
const preview = (chatId: string, messageId: string, removed: boolean) =>
  ({
    type: "remove-card",
    requestId: uuid(),
    chatId,
    messageId,
    removed,
  }) satisfies Command;

it("erases the picture of a page nobody sent, and counts its room while it's there", async () => {
  const { tab } = await start();
  await readLink(tab, PAGE);
  expect([await kept(), await space()]).toEqual([1, PNG.length]);
  await pass(25 * MINUTE);
  expect([await kept(), await space()]).toEqual([0, 0]);
});

it("starts the 10 minutes over when the link is put in again, without another visit", async () => {
  const { chatId, tab } = await start();
  await readLink(tab, PAGE);
  await pass(8 * MINUTE);
  await readLink(tab, PAGE);
  await pass(8 * MINUTE);
  const id = await sendLink(tab, chatId, PAGE);
  expect(await cardIn(tab, chatId, id)).toMatchObject({ title: "Pictured" });
  expect(web.visits).toHaveLength(2);

  await readLink(tab, PAGE);
  await pass(8 * MINUTE);
  await readLink(tab, PAGE);
  await pass(25 * MINUTE);
  expect(await kept(), "only the sent one's picture").toBe(1);
});

it("keeps one picture when two tabs read a page at the same moment", async () => {
  const { ana, tab } = await start();
  const other = await connect(ana);
  await Promise.all([readLink(tab, PAGE), readLink(other, PAGE)]);
  await pass(0);
  expect([await kept(), await space()]).toEqual([1, PNG.length]);
});

it("erases the picture with an address that's edited out, or a message that's deleted for good", async () => {
  const { chatId, tab } = await start();
  await readLink(tab, PAGE);
  const edited = await sendLink(tab, chatId, `Look: ${PAGE}`);
  await done(tab, editTo(chatId, edited, "Never mind"));
  await pass(0);
  expect(await kept()).toBe(0);

  await readLink(tab, PAGE);
  const deleted = await sendLink(tab, chatId, PAGE);
  await done(tab, deletion(chatId, deleted));
  await pass(15 * 24 * 60 * MINUTE);
  expect([await kept(), await space()]).toEqual([0, 0]);
});

it("lets go of a card for good once it can't come back, and keeps one that did", async () => {
  const { chatId, tab } = await start();
  await readLink(tab, PAGE);
  const id = await sendLink(tab, chatId, PAGE);
  await done(tab, preview(chatId, id, true));
  await pass(MINUTE);
  await done(tab, preview(chatId, id, false));
  await pass(10 * MINUTE);
  expect(await cardIn(tab, chatId, id)).toMatchObject({
    title: "Pictured",
    picture: { width: 1200 },
  });

  await done(tab, preview(chatId, id, true));
  await pass(6 * MINUTE);
  expect(await kept()).toBe(0);
  await refused(tab, preview(chatId, id, false), "gone");
});

it("has a card without its picture when that comes too late", async () => {
  web.at(PICTURE, () => new Promise(() => {}));
  const reader = env.LINK_READER.getByName("late picture");
  expect(await reader.read(PAGE, [])).toMatchObject({
    title: "Pictured",
    picture: null,
  });
}, 15_000);

it("shows no picture once there's no room, and counts none", async () => {
  const { tab } = await start();
  await inObject((state) =>
    state.storage.sql.exec("UPDATE space SET bytes = 5e9 - 10"),
  );
  expect(await readLink(tab, PAGE)).toMatchObject({ picture: null });
  await pass(0);
  expect([await kept(), await space()]).toEqual([0, 5e9 - 10]);
});
