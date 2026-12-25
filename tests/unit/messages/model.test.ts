import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModel, inOrder } from "@/app/(app)/(shell)/messages/model";
import type { Connection } from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// What a tab knows, against the stand-in service as Maya.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(10);

async function begin(change?: (connection: Connection) => Connection) {
  const service = createStandIn();
  const model = createModel();
  const connection = service.connect(MEMBERS.maya);
  model.start(change ? change(connection) : connection, MEMBERS.maya);
  await settle();
  return { service, model };
}
const texts = (model: ReturnType<typeof createModel>, chatId: string) =>
  model.state.rooms[chatId]!.items.map((item) =>
    item.kind === "message" ? item.text : item.line.what,
  );

describe("the list", () => {
  it("moves a chat up and counts it when someone writes", async () => {
    const { service, model } = await begin();
    const before = model.state.chats[CHATS.beach]!.you.unread;
    vi.setSystemTime(Date.now() + 60_000);
    service.write({ chatId: CHATS.beach, from: MEMBERS.noah, text: "Hi" });
    await settle();
    const { list, chats } = model.state;
    expect(inOrder([...list.ids], chats)[0]).toBe(CHATS.beach);
    expect(chats[CHATS.beach]!.you.unread).toBe(before + 1);
  });

  it("says it's slow after 10 seconds and gives up after 15", async () => {
    const { model } = await begin((connection) => ({
      ...connection,
      state: { is: "open" },
      send: () => "sent",
    }));
    expect(model.state.list.load).toBe("loading");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(model.state.list.load).toBe("slow");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(model.state.list.load).toBe("failed");
  });
});

describe("a chat", () => {
  it("puts older messages above, until there are none", async () => {
    const { model } = await begin();
    model.open(CHATS.jordan);
    await settle();
    expect(texts(model, CHATS.jordan)).toHaveLength(50);
    for (let i = 0; i < 2; i++) {
      void model.loadOlder(CHATS.jordan);
      await settle();
    }
    expect(texts(model, CHATS.jordan)).toHaveLength(120);
    expect(texts(model, CHATS.jordan)[0]).toBe("Message 1 about Saturday");
    expect(model.state.rooms[CHATS.jordan]!.older).toBe("none");
  });

  it("can't be opened by someone who isn't in it", async () => {
    const { model } = await begin();
    model.open(CHATS.others);
    await settle();
    expect(model.state.rooms[CHATS.others]!.load).toBe("not-found");
  });
});

/** The same connection, noting what's sent. Its state is read, not copied. */
const noting =
  (sent: string[]) =>
  (connection: Connection): Connection => ({
    onEvent: connection.onEvent,
    onState: connection.onState,
    retry: connection.retry,
    close: connection.close,
    address: "",
    get state() {
      return connection.state;
    },
    send(command) {
      sent.push(command.type);
      return connection.send(command);
    },
  });

it("says a chat on screen is closed for a restore, and loads it once it's open", async () => {
  let isClosed = false;
  const { model } = await begin((connection) => {
    let tell: Parameters<Connection["onEvent"]>[0];
    return {
      ...noting([])(connection),
      onEvent(listener) {
        tell = listener;
        return connection.onEvent(listener);
      },
      send(command) {
        if (!isClosed || command.type !== "open")
          return connection.send(command);
        const { requestId } = command;
        queueMicrotask(() =>
          tell({ type: "refused", requestId, why: "closed" }),
        );
        return "sent";
      },
    };
  });
  const load = async () => {
    model.open(CHATS.jordan);
    await settle();
    return model.state.rooms[CHATS.jordan]!.load;
  };
  expect(await load()).toBe("ready");
  isClosed = true;
  expect(await load()).toBe("closed");
  isClosed = false;
  expect(await load()).toBe("ready");
});

it("loads a chat again when its member is back in it", async () => {
  const sent: string[] = [];
  const { service, model } = await begin(noting(sent));
  model.open(CHATS.carpool);
  await settle();
  const chat = model.state.chats[CHATS.carpool]!;
  expect(chat.you.inChat).toBe(false);
  sent.length = 0;
  const back = { ...chat, you: { ...chat.you, inChat: true } };
  service.tell(MEMBERS.maya, {
    type: "changed",
    chatId: CHATS.carpool,
    messages: [],
    chat: back,
    people: null,
  });
  await settle();
  expect(sent).toEqual(["open", "list"]);
});

it("asks for the open chat and the list again when who's blocked changes", async () => {
  const sent: string[] = [];
  const { service, model } = await begin(noting(sent));
  model.open(CHATS.beach);
  await settle();
  const you = model.state.you!;
  sent.length = 0;
  service.tell(MEMBERS.maya, { type: "you", you: { ...you, maySend: false } });
  await settle();
  expect(sent).toEqual([]);
  const blocked = [MEMBERS.noah];
  service.tell(MEMBERS.maya, { type: "you", you: { ...you, blocked } });
  await settle();
  expect(sent).toEqual(["open", "list"]);
});

describe("the count on the menu", () => {
  it("is of chats, and follows what's written and read", async () => {
    const { service, model } = await begin();
    const before = model.state.unread!;
    model.open(CHATS.beach);
    await settle();
    const last = model.state.rooms[CHATS.beach]!.items.at(-1)!;
    model.read(CHATS.beach, last.id);
    await settle();
    expect(model.state.unread).toBe(before - 1);
    for (const text of ["One", "Two"])
      service.write({ chatId: CHATS.beach, from: MEMBERS.noah, text });
    await settle();
    expect(model.state.unread).toBe(before);
  });

  it("leaves out muted and archived chats", async () => {
    const { service, model } = await begin();
    const before = model.state.unread!;
    const chat = model.state.chats[CHATS.beach]!;
    service.tell(MEMBERS.maya, {
      type: "changed",
      chatId: CHATS.beach,
      messages: [],
      chat: { ...chat, you: { ...chat.you, mutedUntil: "for-good" } },
      people: null,
    });
    await settle();
    expect(model.state.unread).toBe(before - 1);
  });
});

it("brings back what was typed, and sends what was waiting once", async () => {
  const service = createStandIn();
  const model = createModel();
  const kept: unknown[] = [];
  const id = crypto.randomUUID();
  model.keepTyped({
    read: () => ({
      drafts: { [CHATS.formal]: "Half a thought" },
      unsent: [
        {
          id,
          chatId: CHATS.jordan,
          text: "From before",
          extras: {},
          at: Date.now(),
          state: "waiting",
        },
      ],
    }),
    keep: (typed) => kept.push(typed),
  });
  model.start(service.connect(MEMBERS.maya));
  model.open(CHATS.jordan);
  await settle();
  expect(model.state.drafts[CHATS.formal]).toBe("Half a thought");
  expect(texts(model, CHATS.jordan).at(-1)).toBe("From before");
  expect(kept.at(-1)).toEqual({
    drafts: { [CHATS.formal]: "Half a thought" },
    unsent: [],
  });
});

describe("sending", () => {
  it("shows at once, and is there once when it's answered", async () => {
    const { model } = await begin();
    model.open(CHATS.jordan);
    await settle();
    model.send(CHATS.jordan, "On my way");
    expect(model.state.unsent).toMatchObject([
      { text: "On my way", state: "sending" },
    ]);
    await settle();
    expect(model.state.unsent).toEqual([]);
    const all = texts(model, CHATS.jordan);
    expect(all.filter((text) => text === "On my way")).toHaveLength(1);
  });

  it("reads the chat it's sent to only while that one is open", async () => {
    const { service, model } = await begin();
    service.write({ chatId: CHATS.jordan, from: MEMBERS.jordan, text: "Hey" });
    await settle();
    const unread = () => model.state.chats[CHATS.jordan]!.you.unread;
    const before = unread();
    expect(before).toBeGreaterThan(0);
    model.send(CHATS.jordan, "From somewhere else");
    await settle();
    expect(unread()).toBe(before);
    model.open(CHATS.jordan);
    await settle();
    model.send(CHATS.jordan, "Hi");
    await settle();
    expect(unread()).toBe(0);
  });

  it("fails after 15 seconds, and trying again never sends it twice", async () => {
    const held: (() => void)[] = [];
    const { service, model } = await begin((connection) => ({
      onEvent: connection.onEvent,
      onState: connection.onState,
      retry: connection.retry,
      close: connection.close,
      address: "",
      get state() {
        return connection.state;
      },
      send(command) {
        if (command.type !== "send") return connection.send(command);
        held.push(() => connection.send(command));
        return "sent";
      },
    }));
    model.open(CHATS.jordan);
    await settle();
    model.send(CHATS.jordan, "Hello?");
    await vi.advanceTimersByTimeAsync(15_000);
    const [failed] = model.state.unsent;
    expect(failed!.state).toBe("failed");
    model.sendAgain(failed!.id);
    expect(model.state.unsent[0]!.state).toBe("sending");
    held.forEach((send) => send());
    await settle();
    expect(model.state.unsent).toEqual([]);
    const other = service.connect(MEMBERS.jordan);
    const seen: string[] = [];
    other.onEvent((event) => {
      if (event.type === "chat")
        for (const item of event.items)
          if (item.kind === "message") seen.push(item.text);
    });
    await settle();
    other.send({
      type: "open",
      requestId: crypto.randomUUID(),
      chatId: CHATS.jordan,
    });
    await settle();
    expect(seen.filter((text) => text === "Hello?")).toHaveLength(1);
  });

  it("sends what was on its way again when the page comes back, and gives up on it after 15 seconds", async () => {
    const service = createStandIn();
    const model = createModel();
    let lose = true;
    const connect = () => {
      const real = service.connect(MEMBERS.maya);
      return {
        onEvent: real.onEvent,
        onState: real.onState,
        retry: real.retry,
        close: real.close,
        address: "",
        get state() {
          return real.state;
        },
        send: (command: Parameters<Connection["send"]>[0]) =>
          lose && command.type === "send" ? "sent" : real.send(command),
      } satisfies Connection;
    };
    model.start(connect(), MEMBERS.maya);
    model.open(CHATS.jordan);
    await settle();
    model.send(CHATS.jordan, "On its way");
    await vi.advanceTimersByTimeAsync(5_000);
    model.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    model.start(connect(), MEMBERS.maya);
    await settle();
    expect(model.state.unsent[0]!.state).toBe("sending");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(model.state.unsent[0]!.state).toBe("failed");
    // Lost once more, then through: it's there once.
    model.sendAgain(model.state.unsent[0]!.id);
    model.stop();
    lose = false;
    model.start(connect(), MEMBERS.maya);
    await settle();
    expect(model.state.unsent).toEqual([]);
    const all = texts(model, CHATS.jordan);
    expect(all.filter((text) => text === "On its way")).toHaveLength(1);
  });

  it("sends one written before there was a connection", async () => {
    const service = createStandIn();
    const model = createModel();
    model.send(CHATS.jordan, "Early");
    model.start(service.connect(MEMBERS.maya), MEMBERS.maya);
    model.open(CHATS.jordan);
    await settle();
    expect(model.state.unsent).toEqual([]);
    expect(texts(model, CHATS.jordan).at(-1)).toBe("Early");
  });

  it("sends again what was on its way when the connection broke", async () => {
    let lose = true;
    const { service, model } = await begin((connection) => ({
      onEvent: connection.onEvent,
      onState: connection.onState,
      retry: connection.retry,
      close: connection.close,
      address: "",
      get state() {
        return connection.state;
      },
      send: (command) =>
        lose && command.type === "send" ? "sent" : connection.send(command),
    }));
    model.open(CHATS.jordan);
    await settle();
    model.send(CHATS.jordan, "Into the dark");
    service.behave({ offline: true });
    lose = false;
    service.behave({ offline: false });
    await settle();
    expect(model.state.unsent).toEqual([]);
  });

  it("waits while offline, and goes once it's back", async () => {
    const { service, model } = await begin();
    model.open(CHATS.jordan);
    await settle();
    service.behave({ offline: true });
    expect(model.state.trouble).toBe("offline");
    model.send(CHATS.jordan, "Later");
    expect(model.state.unsent[0]!.state).toBe("waiting");
    service.behave({ offline: false });
    await settle();
    expect(model.state.unsent).toEqual([]);
    expect(texts(model, CHATS.jordan).at(-1)).toBe("Later");
  });

  it("puts back one that was deleted where it was", async () => {
    const { service, model } = await begin();
    service.behave({ offline: true });
    model.send(CHATS.jordan, "One");
    model.send(CHATS.jordan, "Two");
    const undo = model.deleteUnsent(model.state.unsent[0]!.id);
    expect(model.state.unsent.map((one) => one.text)).toEqual(["Two"]);
    undo();
    expect(model.state.unsent.map((one) => one.text)).toEqual(["One", "Two"]);
  });

  it("says why it was refused, until something else is typed", async () => {
    const { model } = await begin();
    model.send(CHATS.chapter, "Hello all");
    await settle();
    expect(model.state.unsent[0]!.state).toBe("failed");
    expect(model.state.refused[CHATS.chapter]!.why).toBe("not-allowed");
    model.setDraft(CHATS.chapter, "H");
    expect(model.state.refused[CHATS.chapter]).toBeUndefined();
  });
});
