// Replies and the pinned message: what each person is shown of a quoted or
// pinned message, who may reply and pin, and opening a chat around one message.
// The words of an original must never reach someone who may not see it, so
// originals here carry a marker word, and what a tab heard is searched for it.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  readAnswer,
  type ChatView,
  type Command,
  type Line,
  type MemberState,
  type MessageView,
  type Quote,
} from "../../../../lib/messages/contract.ts";
import { CHAPTER_START } from "../../../../lib/messages/may.ts";
import { RESTORED_TABLES } from "../../../../lib/messages/parts/restore.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  closeTabs,
  connect,
  inObject,
  person,
  putMember,
  putSettings,
  request,
  savedWith,
  SECRETS,
  sendCommand,
  signed,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  clock,
  connectWith,
  end,
  HOUR,
  list,
  messageIds,
  MINUTE,
  newChat,
  newer,
  older,
  openChat,
  putChat,
  read,
  say,
  seat,
  SECOND,
  startClock,
  tick,
  until,
  type Said,
} from "./helpers.ts";
import {
  barred,
  deletion,
  done,
  editTo,
  latest,
  reactWith,
  settled,
} from "./changing.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const DAY = 24 * HOUR;
/** In every original that someone mustn't see, and in nothing else. */
const MARK = "Quokka";
const ORIGINAL = "Quokka meets at the north pier";

const three = () =>
  [
    person("Made Up Ana"),
    person("Made Up Ben"),
    person("Made Up Cam"),
  ] as const;

// ---- The commands ----

/** Sends a reply to a message, a second after whatever happened before it. */
async function reply(
  tab: Tab,
  chatId: string,
  to: string,
  text: string,
): Promise<Said & { command: Command }> {
  tick();
  const command = { ...sendCommand(chatId, text), replyTo: to };
  const answer = await tab.ask(command);
  expect(answer, `the answer to the reply "${text}"`).toMatchObject({
    type: "sent",
  });
  const { n, at } = answer as { type: "sent"; n: number; at: number };
  return { id: command.messageId, n, at, text, command };
}

const pinning = (chatId: string, messageId: string | null) =>
  ({
    type: "pin",
    requestId: uuid(),
    chatId,
    messageId,
  }) satisfies Command;

async function pin(tab: Tab, chatId: string, messageId: string | null) {
  tick();
  const command = pinning(chatId, messageId);
  expect(await tab.ask(command), `pin by ${tab.who.name}`).toEqual({
    type: "done",
    requestId: command.requestId,
  });
}

async function refusedAs(
  tab: Tab,
  command: Command,
  why: string,
  what: string,
) {
  expect(await tab.ask(command), what).toEqual({
    type: "refused",
    requestId: command.requestId,
    why,
  });
}

async function deleteForMe(tab: Tab, chatId: string) {
  tick();
  const command: Command = {
    type: "delete-chat",
    requestId: uuid(),
    chatId,
  };
  expect(await tab.ask(command), "delete-chat").toEqual({
    type: "done",
    requestId: command.requestId,
  });
}

/** Takes a message off every screen, as HQ does after a report. */
async function remove(chatId: string, messageId: string) {
  tick();
  const response = await signed("POST", callPath("remove-reported", chatId), {
    reportId: uuid(),
    messageId,
  });
  expect(await response.json()).toEqual({ removed: true });
}

// ---- What was heard ----

/** What's shown of a quoted or pinned message that can be read. */
const shown = (
  original: Said,
  from: Person,
  over: { text?: string; eventId?: string } = {},
): Quote => ({
  state: "shown",
  messageId: original.id,
  from: from.memberId,
  at: original.at,
  text: over.text ?? original.text,
  holds: {
    photos: 0,
    file: null,
    poll: false,
    eventId: over.eventId ?? null,
  },
});

/** Nothing but why it can't be shown, and which message it was. */
const hidden = (
  state: "deleted" | "removed" | "blocked" | "earlier",
  original: Said,
): Quote => ({ state, messageId: original.id });

function nothingHeard(...tabs: Tab[]) {
  for (const tab of tabs) {
    expect(JSON.stringify(tab.events), tab.who.name).not.toContain(MARK);
  }
}

/** Forgets what a tab heard while it could still read the original. */
async function forget(...tabs: Tab[]) {
  await settled(...tabs);
  for (const tab of tabs) tab.events.splice(0);
}

const chatChanges = (tab: Tab): ChatView[] =>
  tab.events.flatMap((event) =>
    event.type === "changed" && event.chat ? [event.chat] : [],
  );

/** The pinned message in the newest "changed" that had the chat. */
function pinnedTold(tab: Tab): Quote | null {
  const last = chatChanges(tab).at(-1);
  expect(last, `the chat, sent to ${tab.who.name}`).toBeDefined();
  return last!.pinned;
}

const messageIn = (
  items: { kind: string; id: string }[],
  id: string,
): MessageView => {
  const found = items.find((item) => item.id === id);
  expect(found, "the message").toBeDefined();
  return found as MessageView;
};

/**
 * The reply's quote and the pinned message as every way of loading them answers:
 * opening, older, newer and around. `before` and `after` are messages this
 * person can read on either side of the reply.
 */
async function loaded(
  tab: Tab,
  chatId: string,
  { before, answer, after }: { before: Said; answer: Said; after: Said },
) {
  const opened = await openChat(tab, chatId);
  const back = await older(tab, chatId, after.id);
  const on = await newer(tab, chatId, before.id);
  const near = await openChat(tab, chatId, answer.id);
  return {
    quotes: [opened, back, on, near].map(
      (one) => messageIn(one.items, answer.id).replyTo,
    ),
    pinned: [opened.chat.pinned, near.chat.pinned],
  };
}

const four = <T>(one: T): T[] => [one, one, one, one];

const listed = async (tab: Tab, chatId: string) => {
  const found = (await list(tab)).chats.find((c) => c.chatId === chatId);
  expect(found, `the chat on ${tab.who.name}'s list`).toBeDefined();
  return found!;
};

const lastQuote = (chat: ChatView) =>
  chat.last?.kind === "message" ? chat.last.replyTo : undefined;

/** The gray lines about pinning, oldest first. */
async function pinLines(tab: Tab, chatId: string) {
  const opened = await openChat(tab, chatId);
  return opened.items.flatMap((item) =>
    item.kind === "line" &&
    (item.line.what === "pinned" || item.line.what === "unpinned")
      ? [{ what: item.line.what, by: item.line.byMemberId }]
      : [],
  );
}

/** A chat of three, with the original already written by the first of them. */
async function scene(over: Parameters<typeof newChat>[1] = {}) {
  const [ana, ben, cam] = three();
  const chatId = await newChat([ana, ben, cam], over);
  const a = await connect(ana);
  const b = await connect(ben);
  const original = await say(a, chatId, ORIGINAL);
  return { ana, ben, cam, chatId, a, b, original };
}

// ---- Quotes and the pin, for each kind of person ----

describe("A quote and the pinned message", () => {
  it("Confirm everyone who can read the original is shown it on the reply and the pin, with the words as they are now", async () => {
    const { ana, cam, chatId, a, b, original } = await scene();
    const before = await say(a, chatId, "Between the two");
    const c = await connect(cam);
    await pin(a, chatId, original.id);
    const answer = await reply(b, chatId, original.id, "I will be there");
    const quote = shown(original, ana);

    await c.next("message", (e) => e.item.id === answer.id);
    expect(messageIn(c.messages(), answer.id).replyTo).toEqual(quote);
    const top = await listed(c, chatId);
    expect(lastQuote(top)).toEqual(quote);
    expect(top.pinned).toEqual(quote);

    const after = await say(a, chatId, "See you");
    expect(await loaded(c, chatId, { before, answer, after })).toEqual({
      quotes: four(quote),
      pinned: [quote, quote],
    });

    await done(a, editTo(chatId, original.id, "Moved to the south pier"));
    const edited = shown(original, ana, { text: "Moved to the south pier" });
    expect(await loaded(c, chatId, { before, answer, after })).toEqual({
      quotes: four(edited),
      pinned: [edited, edited],
    });
    await done(c, reactWith(chatId, answer.id, "👍"));
    await settled(a, b);
    for (const tab of [a, b, c]) {
      expect(latest(tab, answer.id).replyTo, tab.who.name).toEqual(edited);
    }
  });

  it("Confirm a quote of a message that holds an event says which event", async () => {
    const [ana, ben] = three();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    const eventId = uuid();
    tick();
    const command = { ...sendCommand(chatId, "Come to this"), event: eventId };
    const sent = await a.ask(command);
    expect(sent).toMatchObject({ type: "sent" });
    const { n, at } = sent as { type: "sent"; n: number; at: number };
    const original = { id: command.messageId, n, at, text: command.text };

    const answer = await reply(b, chatId, original.id, "Yes");

    const opened = await openChat(a, chatId);
    expect(messageIn(opened.items, answer.id).replyTo).toEqual(
      shown(original, ana, { eventId }),
    );
  });

  it("Confirm someone added later is told only that the reply answers an earlier message, and gets no pinned message", async () => {
    const { ana, ben, cam, chatId, a, b, original } = await scene();
    await pin(a, chatId, original.id);
    const late = person("Made Up Late");
    tick();
    await putMember(late);
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(cam),
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 2 },
      ),
    );
    const l = await connect(late);
    const before = await say(a, chatId, "Welcome");
    const answer = await reply(b, chatId, original.id, "Still on");
    const quote = hidden("earlier", original);

    await l.next("message", (e) => e.item.id === answer.id);
    expect(messageIn(l.messages(), answer.id).replyTo).toEqual(quote);
    const top = await listed(l, chatId);
    expect(lastQuote(top)).toEqual(quote);
    expect(top.pinned).toBeNull();

    const after = await say(a, chatId, "See you");
    expect(await loaded(l, chatId, { before, answer, after })).toEqual({
      quotes: four(quote),
      pinned: [null, null],
    });

    await done(a, reactWith(chatId, answer.id, "👍"));
    await done(b, editTo(chatId, answer.id, "Still on, I think"));
    await settled(l);
    expect(latest(l, answer.id).replyTo).toEqual(quote);

    // Pinned again while they're in the chat: they're told there's nothing.
    await pin(a, chatId, null);
    await pin(a, chatId, original.id);
    await settled(l);
    expect(pinnedTold(l)).toBeNull();
    nothingHeard(l);
  });

  it("Confirm someone who deleted the chat for themselves is told it answers an earlier message, and gets no pinned message", async () => {
    const { chatId, a, b, cam, original } = await scene();
    const c = await connect(cam);
    await pin(a, chatId, original.id);
    await deleteForMe(c, chatId);
    await settled(c);
    expect(pinnedTold(c)).toBeNull();
    await forget(c);

    const before = await say(a, chatId, "A new one");
    const answer = await reply(b, chatId, original.id, "Still on");
    const quote = hidden("earlier", original);

    await c.next("message", (e) => e.item.id === answer.id);
    expect(messageIn(c.messages(), answer.id).replyTo).toEqual(quote);
    const top = await listed(c, chatId);
    expect(lastQuote(top)).toEqual(quote);
    expect(top.pinned).toBeNull();

    const after = await say(a, chatId, "See you");
    expect(await loaded(c, chatId, { before, answer, after })).toEqual({
      quotes: four(quote),
      pinned: [null, null],
    });
    await done(b, editTo(chatId, answer.id, "Still on, I think"));
    await settled(c);
    expect(latest(c, answer.id).replyTo).toEqual(quote);
    nothingHeard(c);
  });

  it("Confirm a message said while someone was out of the chat is an earlier one to them, pinned or not", async () => {
    const [ana, ben, cam] = three();
    const chatId = await newChat([ana, ben, cam]);
    const a = await connect(ana);
    const b = await connect(ben);
    const c = await connect(cam);
    tick();
    const left = Date.now();
    const state = (
      version: number,
      periods: { from: number; until: number | null }[],
    ) =>
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(cam, {
            periods,
            inChat: periods.at(-1)!.until === null,
            leftHow: periods.at(-1)!.until === null ? null : "removed",
          }),
        ],
        { version },
      );
    await putChat(chatId, state(2, [{ from: 1_000, until: left }]));
    const original = await say(a, chatId, ORIGINAL);
    await pin(a, chatId, original.id);
    await settled(c);
    for (const chat of chatChanges(c)) expect(chat.pinned).toBeNull();
    expect((await openChat(c, chatId)).chat.pinned).toBeNull();

    tick();
    await putChat(
      chatId,
      state(3, [
        { from: 1_000, until: left },
        { from: Date.now(), until: null },
      ]),
    );
    const before = await say(a, chatId, "Good to have you back");
    const answer = await reply(b, chatId, original.id, "Still on");
    const after = await say(a, chatId, "See you");

    expect(await loaded(c, chatId, { before, answer, after })).toEqual({
      quotes: four(hidden("earlier", original)),
      pinned: [null, null],
    });
    nothingHeard(c);
  });

  for (const leftHow of ["left", "removed"] as const) {
    it(`Confirm someone who ${leftHow === "left" ? "left" : "was removed from"} the chat gets no pinned message, even one they could read`, async () => {
      const { ana, ben, cam, chatId, a, original } = await scene();
      const c = await connect(cam);
      await pin(a, chatId, original.id);
      tick();
      await putChat(
        chatId,
        chatOf(
          [
            seat(ana),
            seat(ben),
            seat(cam, {
              inChat: false,
              leftHow,
              periods: [{ from: 1_000, until: Date.now() }],
            }),
          ],
          { version: 2 },
        ),
      );

      const opened = await openChat(c, chatId);
      expect(messageIds(opened.items)).toContain(original.id);
      expect(opened.chat.pinned).toBeNull();
      const near = await openChat(c, chatId, original.id);
      expect(near.chat.pinned).toBeNull();
      // One who left has the chat off their list.
      const row = (await list(c)).chats.find((one) => one.chatId === chatId);
      expect(row?.pinned ?? null).toBeNull();
      await forget(c);
      await pin(a, chatId, null);
      await pin(a, chatId, original.id);
      await settled(c);
      for (const chat of chatChanges(c)) expect(chat.pinned).toBeNull();
    });
  }

  for (const state of ["deleted", "removed"] as const) {
    it(`Confirm once the original is ${state} every quote says so without its words, and it's no longer pinned`, async () => {
      const { cam, chatId, a, b, original } = await scene();
      const before = await say(a, chatId, "Between the two");
      const c = await connect(cam);
      await pin(a, chatId, original.id);
      const answer = await reply(b, chatId, original.id, "I will be there");
      const after = await say(a, chatId, "See you");

      if (state === "deleted") {
        await done(a, deletion(chatId, original.id));
      } else {
        await remove(chatId, original.id);
      }
      await forget(a, b, c);
      const quote = hidden(state, original);

      for (const tab of [a, b, c]) {
        expect(await loaded(tab, chatId, { before, answer, after })).toEqual({
          quotes: four(quote),
          pinned: [null, null],
        });
        expect((await listed(tab, chatId)).pinned).toBeNull();
      }
      await done(c, reactWith(chatId, answer.id, "👍"));
      await done(b, editTo(chatId, answer.id, "I was going to"));
      await settled(a, b, c);
      for (const tab of [a, b, c]) {
        expect(latest(tab, answer.id).replyTo, tab.who.name).toEqual(quote);
      }
      nothingHeard(a, b, c, await connect(cam));
    });
  }

  it("Confirm once the original is erased at 12 months the quote says deleted, and the pinned message is gone", async () => {
    const { ana, ben, chatId, a, original } = await scene();
    await pin(a, chatId, original.id);
    clock(3 * DAY);
    const before = await say(await connect(ana), chatId, "Between the two");
    const answer = await reply(
      await connect(ben),
      chatId,
      original.id,
      "I will be there",
    );
    closeTabs();

    clock(367 * DAY);
    for (let i = 0; i < 3; i += 1) {
      tick(MINUTE);
      expect(await runDurableObjectAlarm(chapter())).toBe(true);
    }
    expect(await savedWith(MARK)).toBe(0);
    const reader = await connect(ben);
    const writer = await connect(ana);
    const after = await say(writer, chatId, "A year on");
    const quote = hidden("deleted", original);

    expect(await loaded(reader, chatId, { before, answer, after })).toEqual({
      quotes: four(quote),
      pinned: [null, null],
    });
    expect((await listed(reader, chatId)).pinned).toBeNull();
    await done(writer, reactWith(chatId, answer.id, "👍"));
    await settled(reader);
    expect(latest(reader, answer.id).replyTo).toEqual(quote);
    await refusedAs(
      reader,
      { type: "open", requestId: uuid(), chatId, around: original.id },
      "gone",
      "around an erased message",
    );
    nothingHeard(reader, writer);
  });

  it("Confirm someone who blocked the writer is told only that it's from someone they blocked, on the reply and the pin", async () => {
    const [writer, friend, me] = three();
    const chatId = await newChat(
      [writer, friend, me],
      {},
      { [me.memberId]: { blocked: [writer.memberId] } },
    );
    const w = await connect(writer);
    const f = await connect(friend);
    const mine = await connect(me);
    const original = await say(w, chatId, ORIGINAL);
    const before = await say(f, chatId, "Between the two");
    await pin(w, chatId, original.id);
    const answer = await reply(f, chatId, original.id, "I will be there");
    const quote = hidden("blocked", original);

    await mine.next("message", (e) => e.item.id === answer.id);
    expect(messageIn(mine.messages(), answer.id).replyTo).toEqual(quote);
    const top = await listed(mine, chatId);
    expect(lastQuote(top)).toEqual(quote);
    expect(top.pinned).toEqual(quote);
    const after = await say(f, chatId, "See you");
    expect(await loaded(mine, chatId, { before, answer, after })).toEqual({
      quotes: four(quote),
      pinned: [quote, quote],
    });
    await done(w, reactWith(chatId, answer.id, "👍"));
    await done(w, editTo(chatId, original.id, "Quokka moved to the south"));
    await done(f, editTo(chatId, answer.id, "I was going to"));
    await settled(mine);
    expect(latest(mine, answer.id).replyTo).toEqual(quote);
    await pin(f, chatId, null);
    await pin(f, chatId, original.id);
    await settled(mine);
    expect(pinnedTold(mine)).toEqual(quote);

    // The blocked message itself is theirs to reveal; nothing else may hold
    // its words.
    const rest = JSON.stringify(mine.events, (_, value) =>
      value?.kind === "message" && value.id === original.id ? undefined : value,
    );
    expect(rest).not.toContain(MARK);
  });

  it("Confirm the repeated answer to a reply sent twice shows the quote as this person may see it now", async () => {
    const cases = [
      {
        state: "deleted",
        change: async (s: Awaited<ReturnType<typeof scene>>) => {
          await done(s.a, deletion(s.chatId, s.original.id));
        },
      },
      {
        state: "blocked",
        change: async (s: Awaited<ReturnType<typeof scene>>) => {
          await putMember(s.ben, {
            version: 2,
            blocked: [s.ana.memberId],
          });
        },
      },
      {
        state: "earlier",
        change: async (
          s: Awaited<ReturnType<typeof scene>>,
          sentAt: number,
        ) => {
          await putChat(
            s.chatId,
            chatOf(
              [
                seat(s.ana),
                seat(s.ben, { periods: [{ from: sentAt, until: null }] }),
                seat(s.cam),
              ],
              { version: 2 },
            ),
          );
        },
      },
    ] as const;

    for (const { state, change } of cases) {
      const s = await scene();
      const answer = await reply(s.b, s.chatId, s.original.id, "Count me in");
      await change(s, answer.at);
      await forget(s.b);
      tick();
      await done(s.b, editTo(s.chatId, answer.id, "Count me in, please"));

      const again = await s.b.ask({ ...answer.command, requestId: uuid() });

      expect(again, state).toMatchObject({
        type: "sent",
        message: { replyTo: hidden(state, s.original) },
      });
      await settled(s.b);
      nothingHeard(s.b);
    }
  });

  it("Confirm the push and a report of the reply hold nothing of an original the person couldn't read", async () => {
    const APP = "https://hq.made-up.test";
    const calls: string[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const asked = new Request(input as RequestInfo, init);
      if (asked.url !== `${APP}/api/messages/push`) return real(input, init);
      calls.push(await asked.text());
      return Response.json({ gone: [] });
    });
    await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });

    const { ana, ben, cam, chatId, a, b, original } = await scene();
    await pin(a, chatId, original.id);
    const late = person("Made Up Late");
    const device: MemberState["devices"][number] = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${uuid()}`,
      p256dh: "made-up-key",
      auth: "made-up-auth",
    };
    tick();
    await putMember(late, { push: true, devices: [device] });
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(cam),
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 2 },
      ),
    );
    // A tab that's out of sight, which a push is still for.
    const l = await connectWith(late, await tokenFor(late));
    const away: Command = {
      type: "visible",
      requestId: uuid(),
      visible: false,
      messages: false,
    };
    expect(await l.ask(away)).toMatchObject({ type: "done" });
    const answer = await reply(b, chatId, original.id, "Still on");

    vi.setSystemTime(answer.at + 10 * SECOND);
    await runDurableObjectAlarm(chapter());
    await until(() => calls.length === 1, "the push call");
    expect(calls[0]).toContain(device.endpoint);
    expect(calls.join()).not.toContain(MARK);

    const response = await signed("POST", callPath("report", chatId), {
      reportId: uuid(),
      messageId: answer.id,
      reporterId: late.memberId,
    });
    const report = await response.text();
    expect(response.status, report).toBe(200);
    expect(report).toContain("Still on");
    expect(report).not.toContain(MARK);
    await settled(l);
    nothingHeard(l);
  });
});

// ---- Who may reply to what ----

describe("A reply", () => {
  it("Confirm a reply to a message in another chat, an unknown one, a gray line or one the sender can't read is refused and nothing is saved", async () => {
    const [ana, me, outsider] = three();
    const chatId = await newChat([ana, me]);
    const elsewhere = await newChat([ana, me]);
    const a = await connect(ana);
    const before = await say(a, chatId, "Before they joined");
    const readable = await say(a, chatId, "Since they joined");
    const other = await say(a, elsewhere, "In another chat");
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(me, { periods: [{ from: readable.at, until: null }] }),
        ],
        { version: 2 },
      ),
    );
    tick();
    const line: Line = {
      key: `made-up-line-${uuid()}`,
      at: Date.now(),
      what: "described",
    };
    await putChat(chatId, chatOf([], { version: 2 }), [line]);
    const mine = await connect(me);
    await settled(a);
    const heard = a.messages().length;
    const attempt = async (to: string, what: string) => {
      tick();
      const words = `Refused words about ${what}`;
      await refusedAs(
        mine,
        { ...sendCommand(chatId, words), replyTo: to },
        "gone",
        what,
      );
      await refusedAs(
        mine,
        { ...sendCommand(chatId, words), replyTo: to, silent: true },
        "gone",
        `${what}, sent silently`,
      );
      expect(await savedWith(words), what).toBe(0);
    };

    await attempt(before.id, "a message from before they joined");
    await attempt(other.id, "another chat's message");
    await attempt(uuid(), "a message that doesn't exist");
    await attempt(line.key, "a gray line");
    await deleteForMe(mine, chatId);
    await attempt(readable.id, "a message they deleted for themselves");
    await settled(a);
    expect(a.messages()).toHaveLength(heard);

    await putMember(outsider);
    await refusedAs(
      await connect(outsider),
      { ...sendCommand(chatId, "From outside"), replyTo: readable.id },
      "not-found",
      "an outsider",
    );
  });

  it("Confirm a reply to a message deleted meanwhile that the sender could read is taken, and its quote says deleted", async () => {
    const { chatId, a, b, original } = await scene();
    await done(a, deletion(chatId, original.id));
    await forget(b);

    const answer = await reply(b, chatId, original.id, "Too late?");

    const opened = await openChat(b, chatId);
    expect(messageIn(opened.items, answer.id).replyTo).toEqual(
      hidden("deleted", original),
    );
    nothingHeard(b);
  });
});

// ---- Pinning ----

describe("Pinning", () => {
  it("Confirm pinning tells everyone with a tab open, another replaces it, unpinning clears it, and each change leaves one gray line in a group", async () => {
    const { ana, ben, cam, chatId, a, b, original } = await scene();
    const second = await say(b, chatId, "Bring water");
    const c = await connect(cam);
    const laptop = await connect(ana);
    const all = [a, laptop, b, c];
    const told = async (quote: Quote | null) => {
      await settled(...all);
      for (const tab of all) {
        expect(pinnedTold(tab), tab.who.name).toEqual(quote);
      }
    };

    await pin(a, chatId, original.id);
    await told(shown(original, ana));
    // The one pinned already: no change and no second line.
    await pin(b, chatId, original.id);
    await pin(b, chatId, second.id);
    await told(shown(second, ben));
    expect((await openChat(c, chatId)).chat.pinned).toEqual(shown(second, ben));
    await pin(c, chatId, null);
    await told(null);
    await pin(c, chatId, null);

    expect(await pinLines(c, chatId)).toEqual([
      { what: "pinned", by: ana.memberId },
      { what: "pinned", by: ben.memberId },
      { what: "unpinned", by: cam.memberId },
    ]);
    expect((await openChat(c, chatId)).chat.pinned).toBeNull();
    expect((await listed(c, chatId)).pinned).toBeNull();
  });

  it("Confirm pinning in a one-to-one leaves no gray line", async () => {
    const [ana, ben] = three();
    const chatId = await newChat([ana, ben], { kind: "direct", name: null });
    const a = await connect(ana);
    const b = await connect(ben);
    const message = await say(a, chatId, "By the fountain");

    await pin(b, chatId, message.id);
    expect((await openChat(a, chatId)).chat.pinned).toEqual(
      shown(message, ana),
    );
    await pin(a, chatId, null);
    expect((await openChat(b, chatId)).chat.pinned).toBeNull();
    expect(await pinLines(a, chatId)).toEqual([]);
  });

  it("Confirm a pin makes no chat unread and pushes nothing", async () => {
    const APP = "https://hq.made-up.test";
    const calls: string[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const asked = new Request(input as RequestInfo, init);
      if (asked.url !== `${APP}/api/messages/push`) return real(input, init);
      calls.push(await asked.text());
      return Response.json({ gone: [] });
    });
    await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
    const [ana, ben] = three();
    const chatId = await newChat(
      [ana, ben],
      {},
      {
        [ben.memberId]: {
          push: true,
          devices: [
            {
              endpoint: `https://fcm.googleapis.com/fcm/send/${uuid()}`,
              p256dh: "made-up-key",
              auth: "made-up-auth",
            },
          ],
        },
      },
    );
    const a = await connect(ana);
    const b = await connectWith(ben, await tokenFor(ben));
    const message = await say(a, chatId, "By the fountain");
    await read(b, chatId, message.id);

    await pin(a, chatId, message.id);
    await pin(a, chatId, null);
    await pin(a, chatId, message.id);

    const after = await list(b);
    expect(after.unread).toBe(0);
    expect(after.chats[0]!.you).toMatchObject({
      unread: 0,
      markedUnread: false,
    });
    vi.setSystemTime(Date.now() + MINUTE);
    await runDurableObjectAlarm(chapter());
    await settled(b);
    expect(calls).toEqual([]);
  });

  it("Confirm pinning a deleted, unknown, other chat's or unreadable message is refused as gone", async () => {
    const [ana, me, outsider] = three();
    const chatId = await newChat([ana, me]);
    const elsewhere = await newChat([ana, me]);
    const a = await connect(ana);
    const before = await say(a, chatId, "Before they joined");
    const kept = await say(a, chatId, "Since they joined");
    const deleted = await say(a, chatId, "To be deleted");
    const other = await say(a, elsewhere, "In another chat");
    await putChat(
      chatId,
      chatOf(
        [seat(ana), seat(me, { periods: [{ from: kept.at, until: null }] })],
        { version: 2 },
      ),
    );
    await done(a, deletion(chatId, deleted.id));
    const mine = await connect(me);
    await pin(mine, chatId, kept.id);

    for (const [what, id] of [
      ["a message from before they joined", before.id],
      ["a deleted message", deleted.id],
      ["a message that doesn't exist", uuid()],
      ["another chat's message", other.id],
    ] as const) {
      await refusedAs(mine, pinning(chatId, id), "gone", what);
    }
    expect((await openChat(mine, chatId)).chat.pinned).toEqual(
      shown(kept, ana),
    );

    await putMember(outsider);
    await refusedAs(
      await connect(outsider),
      pinning(chatId, kept.id),
      "not-found",
      "an outsider",
    );
  });

  it("Confirm in a group of more than 20 a plain member can't pin or unpin and a group admin can", async () => {
    const people = Array.from({ length: 21 }, (_, i) =>
      person(`Made Up Member ${i}`),
    );
    const [admin, plain] = people;
    const chatId = await newChat(people);
    await putChat(
      chatId,
      chatOf(
        people.map((one) => seat(one, { isAdmin: one === admin })),
        { version: 2 },
      ),
    );
    const boss = await connect(admin!);
    const mine = await connect(plain!);
    const first = await say(mine, chatId, "Pick me");
    const second = await say(mine, chatId, "Or me");

    await refusedAs(mine, pinning(chatId, first.id), "not-allowed", "pin");
    await pin(boss, chatId, first.id);
    await refusedAs(mine, pinning(chatId, second.id), "not-allowed", "replace");
    await refusedAs(mine, pinning(chatId, null), "not-allowed", "unpin");
    expect((await openChat(mine, chatId)).chat.pinned).toEqual(
      shown(first, plain!),
    );
    await pin(boss, chatId, null);
  });

  it("Confirm a chapter chat's setting decides who may pin", async () => {
    const [plain, picked] = three();
    const chatId = await newChat([plain, picked], {
      kind: "chapter",
      settings: CHAPTER_START,
    });
    const mine = await connect(plain);
    const theirs = await connect(picked);
    await putChat(
      chatId,
      chatOf(
        [
          seat(plain, { lets: ["write", "react", "add"] }),
          seat(picked, { lets: ["write", "react", "add", "pin"] }),
        ],
        {
          version: 2,
          kind: "chapter",
          settings: { ...CHAPTER_START, pin: "some" },
        },
      ),
    );
    const message = await say(mine, chatId, "Pick me");

    await refusedAs(mine, pinning(chatId, message.id), "not-allowed", "pin");
    await pin(theirs, chatId, message.id);
    await refusedAs(mine, pinning(chatId, null), "not-allowed", "unpin");
    await pin(theirs, chatId, null);
  });

  for (const { what, why, bar } of barred("write").filter(
    (one) => !one.what.startsWith("in a chapter chat"),
  )) {
    it(`Confirm someone ${what} can't pin or unpin`, async () => {
      const [me, ben] = three();
      const chatId = await newChat([me, ben]);
      const mine = await connect(me);
      const b = await connect(ben);
      const first = await say(b, chatId, "Before anything changed");
      const second = await say(b, chatId, "And another");
      await pin(mine, chatId, first.id);
      await bar(chatId, me, [ben]);

      for (const id of [second.id, null]) {
        await refusedAs(mine, pinning(chatId, id), why, what);
      }

      // Asked by the one who's still in it.
      expect((await openChat(b, chatId)).chat.pinned).toEqual(
        shown(first, ben),
      );
    });
  }
});

// ---- Around a message ----

describe("Opening a chat around a message", () => {
  it("Confirm it answers 25 messages on each side and says whether there's more either way", async () => {
    const people = [1, 2, 3, 4].map((i) => person(`Made Up Writer ${i}`));
    const chatId = await newChat(people);
    const tabs: Tab[] = [];
    for (const one of people) tabs.push(await connect(one));
    const said: Said[] = [];
    for (let i = 0; i < 80; i += 1) {
      tick(2_000);
      said.push(await say(tabs[i % 4]!, chatId, `Number ${i}`));
    }

    for (const [at, from, to, more] of [
      [39, 14, 65, { older: true, newer: true }],
      [4, 0, 30, { older: false, newer: true }],
      [77, 52, 80, { older: true, newer: false }],
    ] as const) {
      const near = await openChat(tabs[0]!, chatId, said[at]!.id);
      expect(messageIds(near.items), `around number ${at}`).toEqual(
        said.slice(from, to).map((one) => one.id),
      );
      expect(near, `around number ${at}`).toMatchObject(more);
    }
  }, 60_000);

  it("Confirm around a message that can't be read, is in another chat or doesn't exist is refused as gone", async () => {
    const [ana, me] = three();
    const chatId = await newChat([ana, me]);
    const elsewhere = await newChat([ana, me]);
    const a = await connect(ana);
    const before = await say(a, chatId, ORIGINAL);
    const kept = await say(a, chatId, "Since they joined");
    const other = await say(a, elsewhere, "In another chat");
    await putChat(
      chatId,
      chatOf(
        [seat(ana), seat(me, { periods: [{ from: kept.at, until: null }] })],
        { version: 2 },
      ),
    );
    const mine = await connect(me);
    const around = (id: string) =>
      ({ type: "open", requestId: uuid(), chatId, around: id }) as const;

    for (const id of [before.id, other.id, uuid()]) {
      await refusedAs(mine, around(id), "gone", id);
    }
    await deleteForMe(mine, chatId);
    await refusedAs(mine, around(kept.id), "gone", "one they deleted");
    nothingHeard(mine);
  });
});

// ---- After a restore ----

type Rows = { columns: string[]; rows: (string | number | null)[][] };
type Copy = { table: string; data: Rows }[];

const take = (chatId: string): Promise<Copy> =>
  inObject((state) =>
    RESTORED_TABLES.flatMap((table) => {
      const found = state.storage.sql
        .exec<Record<string, string | number | null>>(
          `SELECT * FROM ${table}
           WHERE ${table === "chats" ? "id" : "chat_id"} = ?
           ${table === "messages" ? "ORDER BY n" : ""}`,
          chatId,
        )
        .toArray();
      if (found.length === 0) return [];
      const columns = Object.keys(found[0]!);
      const rows = found.map((row) => columns.map((column) => row[column]!));
      return [{ table, data: { columns, rows } }];
    }),
  );

async function restoreCall(
  name: "restore-start" | "restore-rows" | "restore-finish",
  chatId: string,
  body: unknown,
) {
  const path = callPath(name, chatId);
  const text = JSON.stringify(body);
  const headers = await signCall(
    SECRETS,
    { method: "POST", path, body: text },
    Date.now(),
    "restore",
  );
  const response = await request("POST", path, text, headers);
  const answer = await response.text();
  expect(response.status, `${name}: ${answer}`).toBe(200);
  expect(readAnswer(name, answer).ok, answer).toBe(true);
}

async function restore(
  chatId: string,
  copy: Copy,
  state: ReturnType<typeof chatOf>,
) {
  const run = uuid();
  const { columns, rows } = copy.find((one) => one.table === "messages")!.data;
  const newest = Math.max(...rows.map((r) => Number(r[columns.indexOf("n")])));
  await restoreCall("restore-start", chatId, {
    run,
    restoredTo: Date.now(),
    newest,
  });
  for (const { table, data } of copy) {
    await restoreCall("restore-rows", chatId, { run, table, ...data });
  }
  await restoreCall("restore-finish", chatId, { run, opensWith: "asked" });
  const response = await signed("PUT", callPath("chat", chatId), {
    state,
    lines: [],
    restored: run,
  });
  expect(response.status).toBe(200);
}

const sql = (query: string, ...values: string[]) =>
  inObject((state) => void state.storage.sql.exec(query, ...values));

describe("Restoring a damaged chat", () => {
  it("Confirm a restore puts back a lost reply with its quote", async () => {
    const { ana, ben, cam, chatId, b, original } = await scene();
    const answer = await reply(b, chatId, original.id, "I will be there");
    const copy = await take(chatId);
    await sql("DELETE FROM messages WHERE id = ?", original.id);
    await sql("DELETE FROM messages WHERE id = ?", answer.id);

    await restore(chatId, copy, chatOf([ana, ben, cam].map((o) => seat(o))));

    const opened = await openChat(await connect(ben), chatId);
    expect(messageIn(opened.items, answer.id).replyTo).toEqual(
      shown(original, ana),
    );
  });

  it("Confirm a restore brings back a pin, but not one whose message was deleted since the copy", async () => {
    const kept = await scene();
    await pin(kept.a, kept.chatId, kept.original.id);
    const keptCopy = await take(kept.chatId);
    await sql("DELETE FROM chats WHERE id = ?", kept.chatId);
    await restore(
      kept.chatId,
      keptCopy,
      chatOf([kept.ana, kept.ben, kept.cam].map((o) => seat(o))),
    );
    expect(
      (await openChat(await connect(kept.ben), kept.chatId)).chat.pinned,
    ).toEqual(shown(kept.original, kept.ana));

    const gone = await scene();
    const answer = await reply(
      gone.b,
      gone.chatId,
      gone.original.id,
      "I will be there",
    );
    await pin(gone.a, gone.chatId, gone.original.id);
    const copy = await take(gone.chatId);
    await done(gone.a, deletion(gone.chatId, gone.original.id));
    await sql("DELETE FROM chats WHERE id = ?", gone.chatId);

    await restore(
      gone.chatId,
      copy,
      chatOf([gone.ana, gone.ben, gone.cam].map((o) => seat(o))),
    );

    const reader = await connect(gone.ben);
    const opened = await openChat(reader, gone.chatId);
    expect(opened.chat.pinned).toBeNull();
    expect(messageIn(opened.items, answer.id).replyTo).toEqual(
      hidden("deleted", gone.original),
    );
    expect((await listed(reader, gone.chatId)).pinned).toBeNull();
    nothingHeard(reader);
  });
});
