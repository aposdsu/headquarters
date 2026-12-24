import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createModel, type Asked } from "@/app/(app)/(shell)/messages/model";
import { tomorrowMorning, untilTime } from "@/app/(app)/(shell)/messages/words";
import type { Connection } from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// A member's own list, against the stand-in service as Maya.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(10);
const HOUR = 60 * 60_000;

async function begin(only?: "archived") {
  const service = createStandIn();
  const open = async (lists: string[] = []) => {
    const connection = service.connect(MEMBERS.maya);
    const { send } = connection;
    const model = createModel();
    model.start(
      Object.create(connection, {
        send: {
          value: (command: Parameters<Connection["send"]>[0]) => {
            if (command.type === "list") lists.push(command.requestId);
            return send(command);
          },
        },
      }) as Connection,
      MEMBERS.maya,
    );
    await settle();
    if (only) {
      model.show({ only });
      await settle();
    }
    return model;
  };
  const model = await open();
  const ask = async (command: Asked) => {
    const answer = model.ask(command);
    await settle();
    expect(await answer).toMatchObject({ type: "done" });
  };
  return { service, model, ask, open };
}
const chatId = CHATS.beach;
const muteFor = (ms: number): Asked => ({
  type: "mute",
  chatId,
  until: Date.now() + ms,
  mentions: true,
});

it("counts a muted chat again by itself when its mute ends, in every tab", async () => {
  const { service, model, ask, open } = await begin();
  service.write({ chatId, from: MEMBERS.noah, text: "Hi" });
  await settle();
  const before = model.state.unread!;
  await ask(muteFor(HOUR));
  expect(model.state.unread).toBe(before - 1);
  // One opened later, which was never told of the mute.
  const later = await open();
  expect(later.state.unread).toBe(before - 1);

  await vi.advanceTimersByTimeAsync(HOUR + 2_000);
  for (const one of [model, later]) {
    expect(one.state.unread).toBe(before);
    expect(one.state.chats[chatId]!.you.mutedUntil).toBeNull();
  }
});

it("brings an archived chat back when someone writes, but not a muted one", async () => {
  const { service, model, ask } = await begin();
  await ask({ type: "archive", chatId, archived: true });
  expect(model.state.list.archived).toBe(1);
  service.write({ chatId, from: MEMBERS.noah, text: "Hi" });
  await settle();
  expect(model.state.chats[chatId]!.you.archived).toBe(false);
  expect(model.state.list).toMatchObject({ archived: 0, archivedUnread: 0 });

  await ask({ type: "mute", chatId, until: "for-good", mentions: true });
  await ask({ type: "archive", chatId, archived: true });
  service.write({ chatId, from: MEMBERS.noah, text: "Still there?" });
  await settle();
  expect(model.state.chats[chatId]!.you.archived).toBe(true);
  expect(model.state.list).toMatchObject({ archived: 1, archivedUnread: 1 });
});

it("asks for the list once, however much is written in a chat that isn't on it", async () => {
  const { service, ask, open } = await begin();
  await ask({ type: "mute", chatId, until: "for-good", mentions: true });
  await ask({ type: "archive", chatId, archived: true });
  const lists: string[] = [];
  await open(lists);
  const first = lists.length;
  for (let i = 0; i < 5; i++) {
    service.write({ chatId, from: MEMBERS.noah, text: `Message ${i}` });
    await settle();
  }
  expect(lists.length - first).toBe(1);
});

it("keeps nothing of a deleted chat, and starts again with what's new", async () => {
  const { service, model, ask, open } = await begin();
  const other = await open();
  other.open(chatId);
  await settle();
  expect(other.state.rooms[chatId]!.items.length).toBeGreaterThan(0);
  await ask({ type: "delete-chat", chatId });
  expect(other.state.rooms[chatId]!.items).toEqual([]);
  expect(model.state.chats[chatId]!.you.deleted).toBe(true);
  service.write({ chatId, from: MEMBERS.noah, text: "New" });
  await settle();
  expect(model.state.chats[chatId]!.you).toMatchObject({ unread: 1 });
  expect(model.state.chats[chatId]!.you.deleted).toBeUndefined();
  expect(other.state.rooms[chatId]!.items).toHaveLength(1);
});

it.each([
  ["as the clocks go forward", "2027-03-14T04:00:00Z", "2027-03-14T15:00:00Z"],
  ["as they go back", "2027-11-07T04:00:00Z", "2027-11-07T16:00:00Z"],
  ["on any other day", "2027-02-10T20:00:00Z", "2027-02-11T16:00:00Z"],
  ["just after midnight", "2027-02-10T08:05:00Z", "2027-02-11T16:00:00Z"],
])("ends a mute until tomorrow at 8:00 there, %s", (_when, now, end) => {
  const zone = "America/Los_Angeles";
  const at = tomorrowMorning(Date.parse(now), zone);
  expect(new Date(at).toISOString()).toBe(new Date(end).toISOString());
  expect(untilTime(at, Date.parse(now), zone)).toBe("tomorrow at 8:00 AM");
});
