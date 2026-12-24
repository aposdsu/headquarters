import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import type {
  ChatView,
  Command,
  Connection,
  ConnectionState,
  EventOf,
  MessagesEvent,
} from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// A tab that heard nothing for a while, and what its member deleted for
// themselves on another device meanwhile.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(10);

/** A tab's connection that can sleep: what arrives meanwhile is lost. */
function sleeper(connection: Connection) {
  let asleep = false;
  const events = new Set<(event: MessagesEvent) => void>();
  const states = new Set<(state: ConnectionState) => void>();
  const last = new Map<string, Command>();
  connection.onEvent((event) => {
    if (!asleep) for (const listener of events) listener(event);
  });
  const turn = (to: boolean) => {
    asleep = to;
    for (const listener of states) listener(tab.state);
  };
  const tab: Connection = {
    onEvent: (listener) => {
      events.add(listener);
      return () => void events.delete(listener);
    },
    onState: (listener) => {
      states.add(listener);
      return () => void states.delete(listener);
    },
    address: "",
    get state(): ConnectionState {
      return asleep ? { is: "reconnecting" } : { is: "open" };
    },
    send(command) {
      if (command.type === "list" || command.type === "open")
        last.set(command.type, command);
      if (command.type === "leave") last.delete("open");
      return connection.send(command);
    },
    retry: () => {},
    close: connection.close,
  };
  return {
    tab,
    sleep: () => turn(true),
    wake() {
      turn(false);
      for (const command of last.values()) connection.send(command);
    },
  };
}

it("drops a chat deleted on another device, open or not, once it's back", async () => {
  const service = createStandIn();
  const { tab, sleep, wake } = sleeper(service.connect(MEMBERS.maya));
  const model = createModel();
  model.start(tab, MEMBERS.maya);
  const phone = createModel();
  phone.start(service.connect(MEMBERS.maya), MEMBERS.maya);
  await settle();
  const [shut, open] = [CHATS.beach, CHATS.jordan];
  for (const chatId of [shut, open]) {
    model.open(chatId);
    await settle();
  }
  sleep();
  for (const chatId of [shut, open])
    void phone.ask({ type: "delete-chat", chatId });
  await settle();
  service.write({ chatId: open, from: MEMBERS.jordan, text: "New" });
  await settle();
  expect(model.state.rooms[shut]!.items.length).toBeGreaterThan(0);

  wake();
  await settle();
  const { rooms, chats, list } = model.state;
  expect(rooms[shut]).toBeUndefined();
  expect(chats[shut]!.last).toBeNull();
  expect(list.ids.has(shut)).toBe(false);
  expect(rooms[open]!.items).toMatchObject([{ text: "New" }]);
  expect(chats[open]!.last).toMatchObject({ text: "New" });
  expect(list.ids.has(open)).toBe(true);
});

it("drops one from the part of a long list that isn't asked for again", async () => {
  // Any chat will do, once for each of 35.
  const service = createStandIn();
  const any = createModel();
  any.start(service.connect(MEMBERS.maya), MEMBERS.maya);
  await settle();
  const { chats: some, you } = any.state;
  const like = some[CHATS.beach]!;
  const all = Array.from({ length: 35 }, (_, i): ChatView => {
    const chatId = crypto.randomUUID();
    const movedAt = 1_000_000 - i;
    return { ...like, chatId, movedAt, last: { ...like.last!, chatId, n: 5 } };
  });

  let hear: (event: MessagesEvent) => void = () => {};
  let turn: (state: ConnectionState) => void = () => {};
  let state: ConnectionState = { is: "open" };
  const asked: EventOf<"list">["requestId"][] = [];
  const model = createModel();
  model.start(
    {
      onEvent: (listener) => ((hear = listener), () => {}),
      onState: (listener) => ((turn = listener), () => {}),
      address: "",
      get state() {
        return state;
      },
      send(command) {
        if (command.type === "list") asked.push(command.requestId);
        return "sent";
      },
      retry: () => {},
      close: () => {},
    },
    MEMBERS.maya,
  );
  const answer = (rest: Partial<EventOf<"list">>) =>
    hear({
      type: "list",
      requestId: asked.at(-1)!,
      you: you!,
      chats: all.slice(0, 30),
      more: true,
      unread: 0,
      archived: 0,
      archivedUnread: 0,
      ...rest,
    });
  const back = () => {
    state = { is: "reconnecting" };
    turn(state);
    state = { is: "open" };
    turn(state);
  };
  answer({ cleared: [] });
  model.loadMore();
  answer({ chats: all.slice(30), more: false });
  expect(model.state.list.ids.size).toBe(35);

  back();
  answer({ cleared: [] });
  expect(model.state.list.ids.size).toBe(35);

  const deleted = all[32]!.chatId;
  back();
  answer({ cleared: [{ chatId: deleted, upTo: 5 }] });
  expect(model.state.chats[deleted]!.last).toBeNull();
  expect(model.state.list.ids.has(deleted)).toBe(false);
  // The others there are a scroll away.
  expect(model.state.list).toMatchObject({ more: true });
});
