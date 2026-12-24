import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import replies from "@/app/(app)/(shell)/messages/_parts/replies";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import type { Command, MessagesEvent } from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// Going to a message further back, coming back to the newest, and quotes that
// follow the message they're of. Against the stand-in service, as Maya.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(10);
const CHAT = CHATS.jordan;
/** One of the made-up messages there, the first of which is 1. */
const words = (n: number) => `Message ${n} about Saturday`;

async function begin() {
  const service = createStandIn();
  const connection = service.connect(MEMBERS.maya);
  const sent: Command[] = [];
  const model = createModel();
  model.start(
    {
      onEvent: connection.onEvent,
      onState: connection.onState,
      retry: connection.retry,
      close: connection.close,
      address: "",
      get state() {
        return connection.state;
      },
      send(command) {
        sent.push(command);
        return connection.send(command);
      },
    },
    MEMBERS.maya,
  );
  await settle();
  model.open(CHAT);
  await settle();
  const room = () => model.state.rooms[CHAT]!;
  const texts = () =>
    room().items.flatMap((item) => (item.kind === "message" ? item.text : []));
  const idOf = (n: number) => service.held.messageSaying(CHAT, words(n))!;
  const goTo = async (n: number) => {
    const went = model.goTo(CHAT, idOf(n));
    await settle();
    return went;
  };
  return { service, model, sent, room, texts, idOf, goTo };
}

describe("going to a message", () => {
  it("only outlines one that's loaded, each time it's asked", async () => {
    const { sent, room, idOf, goTo } = await begin();
    const opens = sent.length;
    expect(await goTo(100)).toBe(true);
    const { turn } = room().goesTo;
    expect(await goTo(100)).toBe(true);
    expect(room().goesTo).toEqual({ id: idOf(100), turn: turn + 1 });
    expect(sent).toHaveLength(opens);
  });

  it("loads what's around an old one, then newer ones until the newest", async () => {
    const { model, room, texts, idOf, goTo } = await begin();
    const newest = texts().at(-1);
    expect(await goTo(40)).toBe(true);
    expect(texts()).toEqual(
      Array.from({ length: 51 }, (_, i) => words(15 + i)),
    );
    expect(room()).toMatchObject({
      older: "more",
      newer: "more",
      goesTo: { id: idOf(40) },
    });
    for (let i = 0; i < 2; i++) {
      void model.loadNewer(CHAT);
      await settle();
    }
    expect(texts().at(-1)).toBe(newest);
    expect(room().newer).toBe("none");
  });

  it("keeps a new message out of what's further back, and has it at the newest", async () => {
    const { service, model, room, texts, goTo } = await begin();
    await goTo(40);
    vi.setSystemTime(Date.now() + 60_000);
    service.write({ chatId: CHAT, from: MEMBERS.jordan, text: "New" });
    await settle();
    expect(texts()).not.toContain("New");
    expect(model.state.chats[CHAT]!.last).toMatchObject({ text: "New" });
    const { turn } = room().goesTo;
    model.goToNewest(CHAT);
    await settle();
    expect(texts().at(-1)).toBe("New");
    expect(room()).toMatchObject({
      newer: "none",
      goesTo: { id: null, turn: turn + 1 },
    });
  });

  it("goes to the newest when something is sent from further back, with its quote", async () => {
    const { model, room, texts, idOf, goTo } = await begin();
    await goTo(40);
    vi.setSystemTime(Date.now() + 60_000);
    model.send(CHAT, "Yes", { replyTo: idOf(40) });
    await settle();
    expect(model.state.unsent).toEqual([]);
    expect(texts().filter((text) => text === "Yes")).toHaveLength(1);
    expect(room().newer).toBe("none");
    expect(room().items.at(-1)).toMatchObject({
      replyTo: { state: "shown", text: words(40) },
    });
  });

  it("stays where it is when the message can't be gone to", async () => {
    const { model, room, texts } = await begin();
    const before = texts();
    const { turn } = room().goesTo;
    const went = model.goTo(CHAT, "nothing-by-this-id");
    await settle();
    expect(await went).toBe(false);
    expect(texts()).toEqual(before);
    expect(room().goesTo).toEqual({ id: null, turn });
  });

  it("stays further back when another can't be gone to, also after a new connection", async () => {
    const { service, model, room, texts, goTo } = await begin();
    await goTo(40);
    void model.loadNewer(CHAT);
    await settle();
    const before = room();
    expect(before.newer).toBe("more");
    const went = model.goTo(CHAT, "nothing-by-this-id");
    await settle();
    expect(await went).toBe(false);
    expect(room()).toEqual(before);

    service.behave({ lost: "reconnecting" });
    await settle();
    service.behave({ lost: null });
    await settle();
    // The place it was at is what's loaded again.
    expect(room()).toMatchObject({ newer: "more", goesTo: before.goesTo });
    expect(texts()).toEqual(
      Array.from({ length: 51 }, (_, i) => words(15 + i)),
    );
  });

  it("leaves no old New line to stop at on the way to the newest", async () => {
    const { model, room, idOf, goTo } = await begin();
    model.read(CHAT, room().items.at(-1)!.id);
    await settle();
    // Read by now, and still drawn.
    model.markNew(CHAT, idOf(100));
    await goTo(40);
    model.goToNewest(CHAT);
    await settle();
    expect(room()).toMatchObject({ newer: "none", newFrom: null });
  });

  it("isn't moved by a new connection, and has the newest once the reader is there", async () => {
    const { service, model, room, texts, goTo } = await begin();
    await goTo(40);
    const { turn } = room().goesTo;
    const drop = async () => {
      service.behave({ lost: "reconnecting" });
      await settle();
      vi.setSystemTime(Date.now() + 60_000);
      service.write({ chatId: CHAT, from: MEMBERS.jordan, text: "Meanwhile" });
      service.behave({ lost: null });
      await settle();
    };
    await drop();
    expect(room().goesTo.turn).toBe(turn);
    expect(room().newer).toBe("more");
    while (room().newer === "more") {
      void model.loadNewer(CHAT);
      await settle();
    }
    await drop();
    expect(texts().at(-1)).toBe("Meanwhile");
    expect(room().newer).toBe("none");
  });
});

describe("a quote and the pinned message", () => {
  it("follow an edit, and lose the words when the message is deleted", async () => {
    const { service, model, room } = await begin();
    vi.setSystemTime(Date.now() + 60_000);
    service.write({ chatId: CHAT, from: MEMBERS.jordan, text: "At noon" });
    const messageId = service.held.messageSaying(CHAT, "At noon")!;
    const at = { chatId: CHAT, messageId };
    expect(service.pin(MEMBERS.jordan, at)).toBeNull();
    model.send(CHAT, "Fine", { replyTo: messageId });
    await settle();
    const now = () => {
      const reply = room().items.at(-1);
      return {
        quote: reply?.kind === "message" ? reply.replyTo : null,
        pinned: model.state.chats[CHAT]!.pinned,
      };
    };
    expect(now()).toMatchObject({
      quote: { state: "shown", text: "At noon" },
      pinned: { state: "shown", text: "At noon" },
    });

    service.change(MEMBERS.jordan, { type: "edit", ...at, text: "At one" });
    await settle();
    expect(now()).toMatchObject({
      quote: { state: "shown", text: "At one" },
      pinned: { state: "shown", text: "At one" },
    });

    service.change(MEMBERS.jordan, { type: "delete", ...at });
    await settle();
    expect(now()).toEqual({
      quote: { state: "deleted", messageId },
      pinned: null,
    });
  });
});

describe("replying", () => {
  const replying = async () => {
    const all = await begin();
    const stop = replies.start(all.model);
    const [message] = all.room().items.filter((one) => one.kind === "message");
    const at = { chat: all.model.state.chats[CHAT]!, model: all.model };
    const reply = replies.swipeRight({ ...at, message: message! } as never);
    reply!.choose();
    const sendsWith = () => replies.sendsWith(at as never);
    expect(sendsWith()).toEqual({ replyTo: message!.id });
    return { ...all, stop, sendsWith, n: message!.n };
  };

  it("ends when the member deletes the chat for themselves", async () => {
    const { model, stop, sendsWith } = await replying();
    void model.ask({ type: "delete-chat", chatId: CHAT });
    await settle();
    expect(sendsWith()).toBeNull();
    stop();
  });

  it("ends when they did so on another device while this one heard nothing", async () => {
    const { service, stop, sendsWith, n } = await replying();
    const listed = async (upTo: number) => {
      const cleared = [{ chatId: CHAT, upTo }];
      const event = { type: "list", requestId: "another", cleared };
      service.tell(MEMBERS.maya, event as MessagesEvent);
      await settle();
    };
    // The message came after what they deleted then.
    await listed(n - 1);
    expect(sendsWith()).not.toBeNull();
    await listed(n);
    expect(sendsWith()).toBeNull();
    stop();
  });
});
