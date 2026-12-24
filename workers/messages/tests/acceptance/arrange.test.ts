// What a member does to a chat on their own list: pin, mute, archive, delete
// and mark unread. Nobody else ever gets anything from it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  callPath,
  type Command,
  type EventOf,
} from "../../../../lib/messages/contract.ts";
import {
  everything,
  person,
  signed,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  connectWith,
  end,
  HOUR,
  ids,
  list,
  messageIds,
  newChat,
  newer,
  older,
  openChat,
  read,
  say,
  startClock,
  tick,
} from "./helpers.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const as = async (who: Person) => connectWith(who, await tokenFor(who));

type Ask<T extends Command["type"]> = Omit<
  Extract<Command, { type: T }>,
  "type" | "requestId"
>;
const ask = <T extends Command["type"]>(tab: Tab, type: T, what: Ask<T>) =>
  tab.ask({ type, requestId: uuid(), ...what } as unknown as Command);
async function done<T extends Command["type"]>(
  tab: Tab,
  type: T,
  what: Ask<T>,
) {
  tick();
  expect(await ask(tab, type, what), type).toMatchObject({ type: "done" });
}

const listed = async (tab: Tab) => (await list(tab)).chats.map((c) => c.chatId);
const rowOf = async (tab: Tab, chatId: string) =>
  (await list(tab)).chats.find((c) => c.chatId === chatId)!;
const changes = (tab: Tab) =>
  tab.events.filter((e) => e.type === "changed") as EventOf<"changed">[];

async function pair() {
  const [me, ana] = [person("Maya Chen"), person("Ana Ruiz")];
  const chatId = await newChat([me, ana]);
  return { me, ana, chatId, mine: await as(me), theirs: await as(ana) };
}

describe("Pinning", () => {
  it("Confirm pinned chats come first, latest pinned first, and a sixth is refused", async () => {
    const [me, ana] = [person("Maya Chen"), person("Ana Ruiz")];
    const chats: string[] = [];
    for (let i = 0; i < 6; i += 1) chats.push(await newChat([me, ana]));
    const [mine, theirs] = [await as(me), await as(ana)];
    for (const chatId of chats) await say(theirs, chatId, "Hello");

    await done(mine, "pin-chat", { chatId: chats[0]!, pinned: true });
    await done(mine, "pin-chat", { chatId: chats[1]!, pinned: true });
    expect(await listed(mine)).toEqual([
      chats[1],
      chats[0],
      chats[5],
      chats[4],
      chats[3],
      chats[2],
    ]);

    for (const chatId of chats.slice(2, 5)) {
      await done(mine, "pin-chat", { chatId, pinned: true });
    }
    expect(
      await ask(mine, "pin-chat", { chatId: chats[5]!, pinned: true }),
    ).toMatchObject({ type: "refused", why: "pinned-chats-full" });
    expect((await rowOf(mine, chats[5]!)).you.pinnedAt).toBeNull();

    await done(mine, "pin-chat", { chatId: chats[0]!, pinned: false });
    expect((await rowOf(mine, chats[0]!)).you.pinnedAt).toBeNull();
  });

  it("Confirm each change reaches every tab of that member and nobody else", async () => {
    const { me, chatId, mine, theirs } = await pair();
    const laptop = await as(me);
    const steps = [
      () => done(mine, "pin-chat", { chatId, pinned: true }),
      () => done(mine, "mute", { chatId, until: "for-good", mentions: false }),
      () => done(mine, "archive", { chatId, archived: true }),
      () => done(mine, "delete-chat", { chatId }),
    ];
    for (const step of steps) {
      const before = changes(laptop).length;
      await step();
      await laptop.caughtUp();
      await mine.caughtUp();
      expect(changes(laptop).length).toBeGreaterThan(before);
      expect(changes(laptop).at(-1)).toMatchObject({
        chatId,
        chat: { chatId },
      });
      expect(changes(mine).length).toBe(changes(laptop).length);
    }
    await theirs.caughtUp();
    expect(changes(theirs)).toEqual([]);
  });
});

describe("Muting and archiving", () => {
  it("Confirm a mute ends by itself with nothing written, and a time past 48 hours is refused", async () => {
    const { chatId, mine, theirs } = await pair();
    await say(theirs, chatId, "Hello");
    expect(
      await ask(mine, "mute", {
        chatId,
        until: Date.now() + 49 * HOUR,
        mentions: true,
      }),
    ).toMatchObject({ type: "refused", why: "bad-request" });

    const until = Date.now() + HOUR;
    await done(mine, "mute", { chatId, until, mentions: true });
    expect((await rowOf(mine, chatId)).you.mutedUntil).toBe(until);
    expect((await list(mine)).unread).toBe(0);

    const held = await everything();
    tick(2 * HOUR);
    expect((await rowOf(mine, chatId)).you.mutedUntil).toBeNull();
    expect((await list(mine)).unread).toBe(1);
    expect(await everything()).toEqual(held);

    for (const off of [null, Date.now() - 1_000]) {
      await done(mine, "mute", { chatId, until: "for-good", mentions: true });
      expect((await rowOf(mine, chatId)).you.mutedUntil).toBe("for-good");
      await done(mine, "mute", { chatId, until: off, mentions: true });
      expect((await rowOf(mine, chatId)).you.mutedUntil).toBeNull();
    }
  });

  it("Confirm an archived chat is unpinned, comes back when someone writes unless muted, and pinning brings it back", async () => {
    const { chatId, mine, theirs } = await pair();
    await say(theirs, chatId, "Hello");
    await done(mine, "pin-chat", { chatId, pinned: true });
    await done(mine, "archive", { chatId, archived: true });
    expect(await listed(mine)).toEqual([]);
    expect((await list(mine)).archived).toBe(1);

    await say(theirs, chatId, "Are you there?");
    expect((await rowOf(mine, chatId)).you).toMatchObject({
      archived: false,
      pinnedAt: null,
    });

    await done(mine, "archive", { chatId, archived: true });
    await done(mine, "mute", { chatId, until: "for-good", mentions: true });
    await say(theirs, chatId, "Still there?");
    expect(await listed(mine)).toEqual([]);
    expect(await list(mine)).toMatchObject({
      unread: 0,
      archived: 1,
      archivedUnread: 1,
    });

    await done(mine, "pin-chat", { chatId, pinned: true });
    expect((await rowOf(mine, chatId)).you.archived).toBe(false);
  });

  it("Confirm someone you blocked writing doesn't bring an archived group back", async () => {
    const [me, ana, ben] = [person(), person("Ana Ruiz"), person("Ben Ito")];
    const chatId = await newChat(
      [me, ana, ben],
      {},
      { [me.memberId]: { blocked: [ben.memberId] } },
    );
    const [mine, blocked] = [await as(me), await as(ben)];
    await done(mine, "archive", { chatId, archived: true });
    await say(blocked, chatId, "Hello");
    expect(await listed(mine)).toEqual([]);
  });
});

describe("Deleting a chat for yourself", () => {
  it("Confirm nothing older can be loaded once it's deleted, while the others and a report keep it", async () => {
    const { me, chatId, mine, theirs } = await pair();
    const old = [
      await say(theirs, chatId, "First"),
      await say(theirs, chatId, "Second"),
    ];
    await done(mine, "pin-chat", { chatId, pinned: true });
    await done(mine, "mute", { chatId, until: "for-good", mentions: true });
    await done(mine, "delete-chat", { chatId });
    expect(await listed(mine)).toEqual([]);
    expect((await list(mine)).archived).toBe(0);
    expect(await openChat(mine, chatId)).toMatchObject({
      items: [],
      older: false,
      hidden: false,
    });

    const fresh = await say(theirs, chatId, "Third");
    const back = await rowOf(mine, chatId);
    expect(back.you).toMatchObject({
      pinnedAt: null,
      archived: false,
      unread: 1,
      mutedUntil: "for-good",
    });
    const opened = await openChat(mine, chatId);
    expect(messageIds(opened.items)).toEqual([fresh.id]);
    expect(opened).toMatchObject({ older: false, hidden: false });
    expect(await older(mine, chatId, fresh.id)).toMatchObject({
      items: [],
      hidden: false,
    });
    const gone = { type: "refused", why: "gone" };
    for (const command of [
      { type: "open", around: old[0]!.id },
      { type: "older", before: old[1]!.id },
      { type: "newer", after: old[0]!.id },
    ]) {
      expect(
        await mine.ask({
          requestId: uuid(),
          chatId,
          ...command,
        } as unknown as Command),
        command.type,
      ).toMatchObject(gone);
    }
    expect(messageIds((await newer(mine, chatId, fresh.id)).items)).toEqual([]);
    expect(messageIds((await openChat(theirs, chatId)).items)).toEqual(
      ids([...old, fresh]),
    );

    const report = await signed("POST", callPath("report", chatId), {
      reportId: uuid(),
      messageId: old[1]!.id,
      reporterId: theirs.who.memberId,
    });
    expect(await report.json()).toMatchObject({ found: true });
    expect(mine.who.memberId).toBe(me.memberId);
  });
});

describe("Marking", () => {
  it("Confirm marking unread counts once, reading clears it, and marking read stops at the given moment", async () => {
    const { chatId, mine, theirs } = await pair();
    const first = await say(theirs, chatId, "One");
    await read(mine, chatId, first.id);
    // The first message in a chat changes it for everyone in it.
    await theirs.caughtUp();
    const theirsBefore = changes(theirs).length;

    await done(mine, "mark", {
      chatIds: [chatId],
      unread: true,
      upTo: Date.now(),
    });
    expect((await rowOf(mine, chatId)).you.markedUnread).toBe(true);
    expect((await list(mine)).unread).toBe(1);
    await read(mine, chatId, first.id);
    expect((await rowOf(mine, chatId)).you.markedUnread).toBe(false);

    const second = await say(theirs, chatId, "Two");
    await say(theirs, chatId, "Three");
    await mine.caughtUp();
    const before = changes(mine).length;
    await done(mine, "mark", {
      chatIds: [chatId, uuid()],
      unread: false,
      upTo: second.at,
    });
    await mine.caughtUp();
    expect(
      changes(mine)
        .slice(before)
        .map((c) => c.chatId),
    ).toEqual([chatId]);
    expect((await rowOf(mine, chatId)).you.unread).toBe(1);

    await done(mine, "mark", {
      chatIds: [chatId],
      unread: false,
      upTo: Date.now(),
    });
    expect((await rowOf(mine, chatId)).you.unread).toBe(0);
    await theirs.caughtUp();
    expect(changes(theirs).length).toBe(theirsBefore);
  });
});
