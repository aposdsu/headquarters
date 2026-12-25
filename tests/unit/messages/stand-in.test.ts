import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  type CallBody,
  type ChatState,
  type Command,
  type ConnectionState,
  type EventOf,
  type EventType,
  type Line,
  type MessagesEvent,
} from "@/lib/messages/contract";
import { signCall } from "@/lib/messages/sign";
import {
  CHATS,
  MEMBERS,
  STAND_IN_SECRETS,
  createStandIn,
  type StandIn,
} from "@/lib/messages/stand-in";

const NOW = Date.UTC(2027, 1, 10, 20);
const { maya, jordan, hannah, noah, ryan } = MEMBERS;

beforeEach(() => {
  vi.useFakeTimers({
    now: NOW,
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(10);

type Asked<C = Command> = C extends Command ? Omit<C, "requestId"> : never;

/** A tab, open once this returns. */
async function tabOf(service: StandIn, memberId: string) {
  const connection = service.connect(memberId);
  const events: MessagesEvent[] = [];
  const states: ConnectionState["is"][] = [];
  connection.onEvent((event) => events.push(event));
  connection.onState((state) => states.push(state.is));
  await settle();
  const send = (command: Asked) =>
    connection.send({ ...command, requestId: crypto.randomUUID() } as Command);
  async function ask<T extends EventType>(command: Asked, answer: T) {
    send(command);
    await settle();
    const event = events.findLast((e) => e.type === answer);
    expect(event, answer).toBeDefined();
    return event as EventOf<T>;
  }
  return { connection, events, states, send, ask };
}

const say = (chatId: string, text: string) => ({
  type: "send" as const,
  chatId,
  messageId: crypto.randomUUID(),
  text,
});

/** HQ sends a chat's state. */
async function put(
  service: StandIn,
  chatId: string,
  state: ChatState,
  lines: Line[] = [],
) {
  const path = callPath("chat", chatId);
  const sent: CallBody<"chat"> = { state, lines };
  const body = JSON.stringify(sent);
  const headers = await signCall(
    STAND_IN_SECRETS,
    { method: "PUT", path, body },
    Date.now(),
  );
  const url = `https://messages.test${path}`;
  const answer = await service.fetch(url, { method: "PUT", headers, body });
  expect(answer.status).toBe(200);
  await settle();
}

describe("Someone who's out of a chat", () => {
  /** Hannah's group once Maya is taken out of it, and then changed without her. */
  async function changedWithoutMaya() {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const before = service.held.chat(CHATS.formal)!;
    const without: ChatState = {
      ...before,
      version: 2,
      people: before.people.map((p) =>
        p.memberId === maya
          ? {
              ...p,
              inChat: false,
              leftHow: "removed",
              periods: [{ from: p.periods[0].from, until: Date.now() }],
            }
          : p,
      ),
    };
    await put(service, CHATS.formal, without);
    const told = tab.events.length;
    await vi.advanceTimersByTimeAsync(60_000);
    await put(service, CHATS.formal, {
      ...without,
      version: 3,
      name: "Without Maya",
      description: "Changed",
      people: [
        ...without.people.filter((p) => p.memberId !== noah),
        {
          ...without.people[0],
          memberId: ryan,
          name: "Ryan Cooper",
          isAdmin: false,
        },
      ],
    });
    return { service, tab, before, without, told };
  }

  it("loads the reactions there were when they went", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const open = async () =>
      (
        await tab.ask({ type: "open", chatId: CHATS.formal }, "chat")
      ).items.findLast((item) => item.kind === "message")!;
    const { id: messageId } = await open();
    const react = (memberId: string, emoji: string) =>
      service.change(memberId, {
        type: "react",
        chatId: CHATS.formal,
        messageId,
        emoji,
      });
    react(hannah, "😂");
    await settle();
    const before = service.held.chat(CHATS.formal)!;
    await put(service, CHATS.formal, {
      ...before,
      version: 2,
      people: before.people.map((p) =>
        p.memberId === maya
          ? {
              ...p,
              inChat: false,
              leftHow: "removed",
              periods: [{ from: p.periods[0].from, until: Date.now() }],
            }
          : p,
      ),
    });
    react(noah, "🎉");
    expect(await open()).toMatchObject({
      reactions: [{ emoji: "😂", memberIds: [hannah] }],
    });
  });

  it("is told they're out, then nothing about later changes", async () => {
    const { tab, told } = await changedWithoutMaya();
    const last = tab.events[told - 1];
    expect(last).toMatchObject({
      type: "changed",
      chat: { you: { inChat: false, leftHow: "removed" } },
      people: [],
    });
    expect(tab.events).toHaveLength(told);
  });

  it("keeps seeing the chat as it was when they went", async () => {
    const { tab } = await changedWithoutMaya();
    const { chat } = await tab.ask(
      { type: "open", chatId: CHATS.formal },
      "chat",
    );
    expect(chat).toMatchObject({
      name: "Spring formal",
      description: "Tickets, tables and rides",
      size: 5,
    });
    expect(chat.first.map((p) => p.name)).toEqual([
      "Hannah Park",
      "Priya Raman",
      "Noah Williams",
      "Aisha Mohammed",
    ]);
  });

  it("can't find it by what it's called or who's in it now", async () => {
    const { tab } = await changedWithoutMaya();
    const found = async (search: string) =>
      (await tab.ask({ type: "list", search }, "list")).chats.map(
        (c) => c.chatId,
      );
    expect(await found("without maya")).toEqual([]);
    expect(await found("spring formal")).toEqual([CHATS.formal]);
    expect(await found("ryan")).not.toContain(CHATS.formal);
  });

  it("sees it as it is once they're back", async () => {
    const { service, tab, before } = await changedWithoutMaya();
    await put(service, CHATS.formal, {
      ...before,
      version: 4,
      name: "Welcome back",
    });
    const { chat, people } = await tab.ask(
      { type: "open", chatId: CHATS.formal },
      "chat",
    );
    expect(chat.name).toBe("Welcome back");
    expect(people).toHaveLength(5);
  });
});

describe("A new group nobody has written in", () => {
  const chatId = "00000000-0000-4000-8000-000000000301";
  const added = {
    key: "new:added",
    at: NOW,
    byMemberId: hannah,
    what: "added" as const,
    memberIds: [maya, noah],
  };
  /** Hannah starts one with Maya and Noah in it. */
  async function started() {
    const service = createStandIn();
    const from = service.held.chat(CHATS.formal)!;
    const people = from.people
      .filter((p) => [hannah, maya, noah].includes(p.memberId))
      .map((p) => ({ ...p, periods: [{ from: NOW - 1, until: null }] }));
    const state: ChatState = {
      ...from,
      name: "Surprise",
      startedBy: hannah,
      people,
    };
    await put(service, chatId, state, [added]);
    return { service, state };
  }
  const listed = async (tab: Awaited<ReturnType<typeof tabOf>>) =>
    (await tab.ask({ type: "list" }, "list")).chats.some(
      (chat) => chat.chatId === chatId,
    );

  it("never turns up for someone taken out before the first message", async () => {
    const { service, state } = await started();
    const out = (p: ChatState["people"][number]) =>
      p.memberId === maya
        ? {
            ...p,
            inChat: false,
            leftHow: "removed" as const,
            periods: [{ from: NOW - 1, until: Date.now() }],
          }
        : p;
    const tab = await tabOf(service, maya);
    await put(service, chatId, {
      ...state,
      version: 2,
      people: state.people.map(out),
    });
    await vi.advanceTimersByTimeAsync(1_000);
    service.write({ chatId, from: hannah, text: "Don't tell Maya" });
    await settle();
    expect(tab.events).toEqual([]);
    expect(await listed(tab)).toBe(false);
    expect(await listed(await tabOf(service, noah))).toBe(true);
  });

  it("isn't announced by reading a gray line in it", async () => {
    const { service } = await started();
    const phone = await tabOf(service, maya);
    const laptop = await tabOf(service, maya);
    await phone.ask({ type: "open", chatId }, "chat");
    await phone.ask({ type: "read", chatId, upTo: added.key }, "done");
    expect(phone.events.map((e) => e.type)).toEqual(["chat", "done"]);
    expect(laptop.events).toEqual([]);
  });
});

describe("Searching the list", () => {
  it("finds a chat by anyone in it, however many there are", async () => {
    const tab = await tabOf(createStandIn(), maya);
    const { chats } = await tab.ask(
      { type: "list", search: "member 25" },
      "list",
    );
    expect(chats.map((c) => c.chatId)).toEqual([CHATS.chapter]);
    expect(chats[0].first.map((p) => p.name)).not.toContain("Member 25");
  });
});

describe("A message someone sends", () => {
  it("reaches their other tabs, and is only answered in the one that sent it", async () => {
    const service = createStandIn();
    const phone = await tabOf(service, maya);
    const laptop = await tabOf(service, maya);
    await phone.ask(say(CHATS.jordan, "From the phone"), "sent");
    const kinds = (events: MessagesEvent[]) => events.map((e) => e.type);
    expect(kinds(phone.events)).toEqual(["sent"]);
    expect(kinds(laptop.events)).toEqual(["message"]);
  });
});

describe("A message sent twice", () => {
  it("gets the same answer, with the message as it is now once it has changed", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const message = say(CHATS.jordan, "Meet at five");
    const { requestId: _first, ...first } = await tab.ask(message, "sent");
    const { requestId: _again, ...again } = await tab.ask(message, "sent");
    expect(again).toEqual(first);

    const { chatId, messageId } = message;
    const text = "Meet at six";
    service.change(maya, { type: "edit", chatId, messageId, text });
    expect(await tab.ask(message, "sent")).toMatchObject({
      ...first,
      message: { id: messageId, text, reactions: [] },
    });
  });
});

describe("How far someone has read when they send a message", () => {
  const unreadIn = async (
    tab: Awaited<ReturnType<typeof tabOf>>,
    chatId: string,
  ) =>
    (await tab.ask({ type: "list" }, "list")).chats.find(
      (c) => c.chatId === chatId,
    )?.you.unread;

  it("is up to it when they have the chat open, on their other tabs too", async () => {
    const service = createStandIn();
    const phone = await tabOf(service, maya);
    const laptop = await tabOf(service, maya);
    expect(await unreadIn(phone, CHATS.jordan)).toBe(1);
    await phone.ask({ type: "open", chatId: CHATS.jordan }, "chat");
    await phone.ask(say(CHATS.jordan, "On my way"), "sent");
    expect(await unreadIn(phone, CHATS.jordan)).toBe(0);
    expect(laptop.events.at(-1)).toMatchObject({
      type: "changed",
      chatId: CHATS.jordan,
      chat: { you: { unread: 0 } },
    });
  });

  it("stays where it was when another chat is open, or none", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    await tab.ask(say(CHATS.jordan, "From nowhere"), "sent");
    expect(await unreadIn(tab, CHATS.jordan)).toBe(1);

    await tab.ask({ type: "open", chatId: CHATS.jordan }, "chat");
    await tab.ask({ type: "open", chatId: CHATS.formal }, "chat");
    await tab.ask(say(CHATS.jordan, "From another chat"), "sent");
    expect(await unreadIn(tab, CHATS.jordan)).toBe(1);

    await tab.ask({ type: "open", chatId: CHATS.jordan }, "chat");
    await tab.ask({ type: "leave" }, "done");
    await tab.ask(say(CHATS.jordan, "After closing it"), "sent");
    expect(await unreadIn(tab, CHATS.jordan)).toBe(1);
  });

  it("leaves what came in unread when the message waited and they moved on", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    await tab.ask({ type: "open", chatId: CHATS.jordan }, "chat");
    service.behave({ offline: true });
    tab.send(say(CHATS.jordan, "Written offline"));
    tab.send({ type: "leave" });
    service.write({
      chatId: CHATS.jordan,
      from: jordan,
      text: "Change of plan",
    });
    service.behave({ offline: false });
    await settle();
    expect(tab.events.at(-1)?.type).toBe("sent");
    expect(await unreadIn(tab, CHATS.jordan)).toBe(2);
  });
});

describe("Changing a message", () => {
  const newest = async (
    tab: Awaited<ReturnType<typeof tabOf>>,
    chatId: string,
  ) =>
    (await tab.ask({ type: "open", chatId }, "chat")).items.findLast(
      (item) => item.kind === "message",
    )!;

  it("keeps one reaction from each person, the most used first", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const { id: messageId } = await newest(tab, CHATS.formal);
    const react = (memberId: string, emoji: string | null) =>
      service.change(memberId, {
        type: "react",
        chatId: CHATS.formal,
        messageId,
        emoji,
      });
    expect(react(hannah, "😂")).toBeNull();
    expect(react(noah, "🎉")).toBeNull();
    expect(react(MEMBERS.priya, "🎉")).toBeNull();
    expect(await newest(tab, CHATS.formal)).toMatchObject({
      reactions: [
        { emoji: "🎉", memberIds: [noah, MEMBERS.priya] },
        { emoji: "😂", memberIds: [hannah] },
      ],
    });
    react(noah, "😂");
    react(MEMBERS.priya, null);
    expect(await newest(tab, CHATS.formal)).toMatchObject({
      reactions: [{ emoji: "😂", memberIds: [hannah, noah] }],
    });
    expect(react(jordan, "🎉")).toBe("not-found");
  });

  it("edits your own words for 5 minutes, and says so only when they changed", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const mine = say(CHATS.jordan, "See you their");
    await tab.ask(mine, "sent");
    const edit = (memberId: string, text: string) =>
      service.change(memberId, {
        type: "edit",
        chatId: CHATS.jordan,
        messageId: mine.messageId,
        text,
      });
    expect(edit(maya, "See you their")).toBeNull();
    expect(await newest(tab, CHATS.jordan)).toMatchObject({ editedAt: null });
    expect(edit(jordan, "Not mine to change")).toBe("not-allowed");
    expect(edit(maya, " ")).toBe("empty");
    const editedAt = Date.now();
    expect(edit(maya, "See you there")).toBeNull();
    expect(await newest(tab, CHATS.jordan)).toMatchObject({
      text: "See you there",
      editedAt,
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
    expect(edit(maya, "Too late")).toBe("edit-too-late");
    // Sent again, because the answer to it was lost.
    expect(edit(maya, "See you there")).toBeNull();
  });

  it("deletes your own for everyone, off the list and out of what's unread", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const { id: messageId } = await newest(tab, CHATS.jordan);
    const remove = (memberId: string) =>
      service.change(memberId, {
        type: "delete",
        chatId: CHATS.jordan,
        messageId,
      });
    expect(remove(maya)).toBe("not-allowed");
    expect(remove(jordan)).toBeNull();
    expect(remove(jordan)).toBeNull();
    await settle();
    expect(tab.events.findLast((e) => e.type === "changed")).toMatchObject({
      messages: [{ id: messageId, text: "", gone: "deleted" }],
      chat: { you: { unread: 0 }, last: { id: messageId, text: "" } },
    });
    expect(
      service.change(maya, {
        type: "react",
        chatId: CHATS.jordan,
        messageId,
        emoji: "🎉",
      }),
    ).toBe("gone");
  });
});

describe("Mentions", () => {
  it("are kept only for people in the chat, by their own names, and the sender is told which", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const { people } = await tab.ask(
      { type: "open", chatId: CHATS.formal },
      "chat",
    );
    const { name } = people.find((one) => one.memberId === hannah)!;
    const text = `@${name} @Jordan @Everyone`;
    const inIt = { memberId: hannah, start: 0, length: name.length + 1 };
    const notInIt = { memberId: jordan, start: text.indexOf("@J"), length: 7 };
    const notHers = { memberId: hannah, start: text.indexOf("@E"), length: 9 };
    const command = {
      ...say(CHATS.formal, text),
      mentions: [inIt, notInIt, notHers],
    };
    const kept = { text, mentions: [inIt] };
    expect((await tab.ask(command, "sent")).message).toMatchObject(kept);
    expect((await tab.ask(command, "sent")).message).toMatchObject(kept);
    const { items } = await tab.ask(
      { type: "open", chatId: CHATS.formal },
      "chat",
    );
    expect(items.at(-1)).toMatchObject(kept);
  });
});

describe("A connection that's lost", () => {
  it("can be reconnecting, while messages wait and nothing else does", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    service.behave({ lost: "reconnecting" });
    expect(tab.connection.state).toEqual({ is: "reconnecting" });
    expect(tab.send(say(CHATS.jordan, "Soon"))).toBe("waiting");
    expect(tab.send({ type: "typing", chatId: CHATS.jordan })).toBe("not-sent");
    service.behave({ lost: null });
    await settle();
    expect(tab.events.filter((e) => e.type === "sent")).toHaveLength(1);
  });

  it("can give up until it's tried again, and keeps what waited", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    service.behave({ lost: "stopped" });
    expect(tab.connection.state).toEqual({ is: "stopped" });
    expect(tab.send(say(CHATS.jordan, "Later"))).toBe("waiting");

    tab.connection.retry();
    await settle();
    expect(tab.states).toEqual(["open", "stopped", "reconnecting", "stopped"]);

    service.behave({ lost: null });
    await settle();
    expect(tab.connection.state).toEqual({ is: "open" });
    expect(tab.events.filter((e) => e.type === "sent")).toHaveLength(1);
  });

  it("takes no new message while it's paused, and sends one that waited after", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    service.behave({ offline: true });
    expect(tab.send(say(CHATS.jordan, "Before the pause"))).toBe("waiting");
    service.behave({ offline: false, pausedUntil: NOW + 60_000 });
    expect(tab.send(say(CHATS.jordan, "During it"))).toBe("not-sent");
    expect(tab.events.filter((e) => e.type === "sent")).toHaveLength(0);
    service.behave({ pausedUntil: null });
    await settle();
    expect(tab.events.filter((e) => e.type === "sent")).toHaveLength(1);
  });
});

describe("HQ's calls about reports", () => {
  async function call(
    service: StandIn,
    name: "report" | "remove-reported",
    body: CallBody<"report"> | CallBody<"remove-reported">,
  ) {
    const request = {
      method: "POST",
      path: callPath(name, CHATS.jordan),
      body: JSON.stringify(body),
    };
    const response = await service.fetch(
      `https://messages.test${request.path}`,
      {
        ...request,
        headers: await signCall(STAND_IN_SECRETS, request, Date.now()),
      },
    );
    return response.json();
  }
  /** Jordan writes 12 messages, a second apart; answers their ids. */
  async function twelve(service: StandIn) {
    const tab = await tabOf(service, jordan);
    const ids: string[] = [];
    for (let i = 1; i <= 12; i++) {
      await vi.advanceTimersByTimeAsync(1_000);
      const said = say(CHATS.jordan, `Number ${i}`);
      ids.push(said.messageId);
      await tab.ask(said, "sent");
    }
    return ids;
  }

  it("copies the message and the 10 before it, oldest first", async () => {
    const service = createStandIn();
    const ids = await twelve(service);
    const answer = await call(service, "report", {
      reportId: crypto.randomUUID(),
      messageId: ids[11]!,
      reporterId: maya,
    });
    expect(answer.found).toBe(true);
    expect(answer.messages.map((m: { id: string }) => m.id)).toEqual(
      ids.slice(1),
    );
  });

  it("finds nothing for someone who was never in the chat", async () => {
    const service = createStandIn();
    const [messageId] = await twelve(service);
    expect(
      await call(service, "report", {
        reportId: crypto.randomUUID(),
        messageId: messageId!,
        reporterId: ryan,
      }),
    ).toEqual({ found: false, messages: [] });
  });

  it("removes a message once, and keeps its words for a report", async () => {
    const service = createStandIn();
    const ids = await twelve(service);
    const messageId = ids[11]!;
    const reportId = crypto.randomUUID();
    const remove = (forReport: string) =>
      call(service, "remove-reported", { reportId: forReport, messageId });
    const tab = await tabOf(service, maya);
    expect(await remove(reportId)).toEqual({ removed: true });
    await settle();
    const changed = tab.events.findLast((e) => e.type === "changed");
    expect(changed?.messages).toMatchObject([
      { id: messageId, text: "", gone: "removed" },
    ]);
    // The same report asking again never got its answer.
    expect(await remove(reportId)).toEqual({ removed: true });
    expect(await remove(crypto.randomUUID())).toEqual({ removed: false });
    const report = await call(service, "report", {
      reportId: crypto.randomUUID(),
      messageId,
      reporterId: maya,
    });
    expect(report.messages.at(-1)).toMatchObject({
      text: "Number 12",
      gone: "removed",
    });
  });
});

describe("Someone whose account was deleted", () => {
  async function erase(service: StandIn, memberId: string) {
    const path = callPath("delete-member", memberId);
    const headers = await signCall(
      STAND_IN_SECRETS,
      { method: "DELETE", path, body: "" },
      Date.now(),
    );
    const answer = await service.fetch(`https://messages.test${path}`, {
      method: "DELETE",
      headers,
    });
    expect(answer.status).toBe(200);
    await settle();
  }
  const idsIn = (service: StandIn) =>
    service.held.chat(CHATS.formal)!.people.map((p) => p.memberId);

  it("has no place left in a chat once erased, and a late state doesn't bring it back", async () => {
    const service = createStandIn();
    const tab = await tabOf(service, maya);
    const before = service.held.chat(CHATS.formal)!;
    expect(idsIn(service)).toContain(noah);

    await erase(service, noah);
    const opened = await tab.ask(
      { type: "open", chatId: CHATS.formal },
      "chat",
    );
    expect(opened.people.map((p) => p.memberId)).not.toContain(noah);
    expect(idsIn(service)).not.toContain(noah);

    await put(service, CHATS.formal, {
      ...before,
      version: before.version + 1,
      people: before.people.map((p) =>
        p.memberId === noah
          ? {
              ...p,
              name: "Former member",
              inChat: false,
              gone: "account-deleted",
            }
          : p,
      ),
    });
    expect(idsIn(service)).not.toContain(noah);
  });
});
