import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import {
  everyoneTyping,
  followPresence,
  isOnline,
  onlineBesides,
  readersOfLast,
} from "@/app/(app)/(shell)/messages/presence/model";
import type { Command } from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// What a tab keeps of who's online, typing and has read, as Maya, and when it
// says that she's typing.

const { maya, jordan, priya } = MEMBERS;
const SECOND = 1_000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(10);

async function begin() {
  const service = createStandIn();
  const model = createModel();
  const stop = followPresence(model);
  const connection = service.connect(maya);
  const sent: Command[] = [];
  const { send } = connection;
  connection.send = (command) => {
    sent.push(command);
    return send(command);
  };
  model.start(connection, maya);
  await settle();
  return {
    service,
    model,
    stop,
    typed: () =>
      sent.flatMap((one) => (one.type === "typing" ? [one.chatId] : [])),
    readers: () => readersOfLast(model.state, model.state.chats[CHATS.jordan]!),
    async tell(event: Parameters<typeof service.tell>[1]) {
      service.tell(maya, event);
      await settle();
    },
  };
}

const online = (memberId: string, is = true) => ({ memberId, online: is });

describe("who's online", () => {
  it("follows who comes and goes, and starts over when it's told everyone", async () => {
    const { model, tell } = await begin();
    await tell({ type: "online", all: true, people: [online(jordan)] });
    await tell({ type: "online", all: false, people: [online(priya)] });
    expect(isOnline(model.state, jordan)).toBe(true);
    expect(isOnline(model.state, priya)).toBe(true);
    await tell({ type: "online", all: false, people: [online(jordan, false)] });
    expect(isOnline(model.state, jordan)).toBe(false);
    await tell({ type: "online", all: true, people: [] });
    expect(isOnline(model.state, priya)).toBe(false);
  });

  it("counts the others in a group, not the member looking", async () => {
    const { model, tell } = await begin();
    model.open(CHATS.formal);
    await settle();
    const others = model.state.rooms[CHATS.formal]!.people.filter(
      (one) => one.memberId !== maya,
    ).slice(0, 2);
    const people = [maya, ...others.map((one) => one.memberId)];
    await tell({
      type: "online",
      all: true,
      people: people.map((id) => online(id)),
    });
    expect(onlineBesides(model.state, CHATS.formal)).toBe(2);
  });

  it("knows of nobody online or typing once the connection is lost", async () => {
    const { service, model, tell } = await begin();
    await tell({ type: "online", all: true, people: [online(jordan)] });
    await tell({ type: "typing", chatId: CHATS.jordan, memberId: jordan });
    service.behave({ lost: "reconnecting" });
    await settle();
    expect(isOnline(model.state, jordan)).toBe(false);
    expect(everyoneTyping(model.state)).toEqual([]);
    service.behave({ lost: null });
    await settle();
    expect(isOnline(model.state, jordan)).toBe(false);
  });
});

describe("someone typing", () => {
  const typing = {
    type: "typing",
    chatId: CHATS.jordan,
    memberId: jordan,
  } as const;

  it("goes 12 seconds after the last word of it", async () => {
    const { model, tell } = await begin();
    await tell(typing);
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    await tell(typing);
    await vi.advanceTimersByTimeAsync(11 * SECOND);
    expect(everyoneTyping(model.state)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(everyoneTyping(model.state)).toEqual([]);
  });

  it("is gone when Messages was left and opened again", async () => {
    const { model, stop, tell } = await begin();
    await tell(typing);
    stop();
    const stopAgain = followPresence(model);
    expect(everyoneTyping(model.state)).toEqual([]);
    await tell(typing);
    expect(everyoneTyping(model.state)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(12 * SECOND);
    expect(everyoneTyping(model.state)).toEqual([]);
    stopAgain();
  });

  it("goes at once when their message comes", async () => {
    const { service, model, tell } = await begin();
    await tell(typing);
    service.write({ chatId: CHATS.jordan, from: jordan, text: "There" });
    await settle();
    expect(everyoneTyping(model.state)).toEqual([]);
  });

  it("is said of this member while they write, and not again for a while", async () => {
    const { model, typed } = await begin();
    model.setDraft(CHATS.jordan, "H");
    model.setDraft(CHATS.jordan, "Hi");
    expect(typed()).toEqual([CHATS.jordan]);
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    model.setDraft(CHATS.jordan, "Hi t");
    expect(typed()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SECOND);
    model.setDraft(CHATS.jordan, "Hi th");
    expect(typed()).toHaveLength(2);
    // Sending empties the box, which isn't typing.
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    model.setDraft(CHATS.jordan, "");
    expect(typed()).toHaveLength(2);
  });

  it("isn't said in a big chat, while its setting is off or for words from before", async () => {
    const { service, model, tell, typed } = await begin();
    model.setDraft(CHATS.chapter, "Hello all");
    expect(typed()).toEqual([]);
    await tell({ type: "you", you: { ...model.state.you!, showSeen: false } });
    model.setDraft(CHATS.jordan, "Hi");
    expect(typed()).toEqual([]);
    await tell({ type: "you", you: { ...model.state.you!, showSeen: true } });
    service.behave({ lost: "reconnecting" });
    model.setDraft(CHATS.jordan, "Hi there");
    service.behave({ lost: null });
    await settle();
    expect(typed()).toEqual([]);
  });
});

describe("Seen", () => {
  it("is under this member's own last message only, until someone answers", async () => {
    const { service, model, tell, readers } = await begin();
    model.open(CHATS.jordan);
    await settle();
    const seen = (messageId: string) =>
      tell({
        type: "seen",
        chatId: CHATS.jordan,
        all: true,
        seen: [{ memberId: jordan, messageId }],
      });
    const newest = () => model.state.rooms[CHATS.jordan]!.items.at(-1)!.id;

    model.send(CHATS.jordan, "On my way");
    await settle();
    expect(readers()).toEqual([]);
    await seen(newest());
    expect(readers()).toEqual([jordan]);

    model.send(CHATS.jordan, "Nearly there");
    expect(readers()).toEqual([]);
    await settle();
    expect(readers(), "they read only the one before").toEqual([]);
    await seen(newest());
    expect(readers()).toEqual([jordan]);

    service.write({ chatId: CHATS.jordan, from: jordan, text: "Great" });
    await settle();
    await seen(newest());
    expect(readers()).toEqual([]);
  });

  it("keeps the others when one reads further, and starts over when it's told everyone", async () => {
    const { model, tell, readers } = await begin();
    model.open(CHATS.jordan);
    await settle();
    model.send(CHATS.jordan, "On my way");
    await settle();
    const messageId = model.state.rooms[CHATS.jordan]!.items.at(-1)!.id;
    const seen = (all: boolean, ...memberIds: string[]) =>
      tell({
        type: "seen",
        chatId: CHATS.jordan,
        all,
        seen: memberIds.map((memberId) => ({ memberId, messageId })),
      });
    await seen(true, jordan);
    await seen(false, priya);
    await seen(false, priya);
    expect(readers()).toEqual([jordan, priya]);
    await seen(true, priya);
    expect(readers()).toEqual([priya]);
  });
});
