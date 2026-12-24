// Who may write, react, add and remove in a chapter chat, asked over a real
// connection, and removing someone else's message. HQ is faked at `fetch`.
//
// The service knows nothing of groups or positions: HQ's state says, for each
// person, what the settings come to (`lets`). So each kind of person here is a
// seat in that state, written out, and each expected answer is written out too.
//
// The interface these assume:
//
//   command { type: "remove", chatId, messageId }. Answered "done", or refused
//   "not-allowed" for whoever may not and for your own message, and "gone" for
//   a message they can't read. Done again when it's already gone. Everyone gets
//   "changed" with `gone: "removed"`, and nothing sent to anyone holds the
//   remover's id or that it was reported.
//   The service then calls POST /api/messages/removed
//   { key, chatId, byMemberId, at }, again with the same key until HQ answers
//   well.
import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ChatState,
  type Command,
  type MessagesEvent,
  type Thing,
} from "../../../../lib/messages/contract.ts";
import { CHAPTER_START } from "../../../../lib/messages/may.ts";
import { checkCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  everything,
  inObject,
  person,
  putMember,
  putSettings,
  savedWith,
  SECRETS,
  sendCommand,
  uuid,
  connect,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  MINUTE,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
  until,
  HOUR,
} from "./helpers.ts";
import { deletion, done } from "./changing.ts";

const APP = "https://hq.made-up.test";
const PATH = "/api/messages/removed";
const DAY = 24 * HOUR;

type Removed = { key: string; chatId: string; byMemberId: string; at: number };
let calls: { body: Removed; signed: boolean }[] = [];
let answer: () => Response;

beforeEach(async () => {
  await begin();
  startClock();
  calls = [];
  answer = () => Response.json({ ok: true });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}${PATH}`) return real(input, init);
    const body = await request.text();
    calls.push({
      body: JSON.parse(body) as Removed,
      signed:
        request.method === "POST" &&
        (await checkCall(
          SECRETS,
          { method: "POST", path: PATH, body },
          request.headers,
          Date.now(),
        )),
    });
    return answer();
  });
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const settings = () =>
  putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });

/** Runs whatever has come due by this time. */
async function run(time: number) {
  vi.setSystemTime(time);
  for (let i = 0; i < 10; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > time) return;
    await runDurableObjectAlarm(chapter());
  }
}

const removal = (chatId: string, messageId: string) =>
  ({
    type: "remove",
    requestId: uuid(),
    chatId,
    messageId,
  }) satisfies Command;

/** "yes", or why it was refused. */
const outcome = (event: MessagesEvent) =>
  event.type === "refused" ? event.why : "yes";

// ---- Every setting, every choice, every kind of person ----

type Kind =
  "admin" | "reached" | "unreached" | "takenOut" | "sendingOff" | "neverIn";
type Choice = "everyone" | "admins" | "some";
type Asked = Extract<Thing, "write" | "react" | "add" | "remove">;

/** What each choice lets each kind do, as HQ would send it. */
const LETS_HAS: Record<Choice, Record<Kind, boolean>> = {
  everyone: {
    admin: true,
    reached: true,
    unreached: true,
    // Left in on purpose: being out beats whatever a setting says.
    takenOut: true,
    sendingOff: true,
    neverIn: false,
  },
  admins: {
    admin: true,
    reached: false,
    unreached: false,
    takenOut: false,
    sendingOff: false,
    neverIn: false,
  },
  some: {
    admin: true,
    reached: true,
    unreached: false,
    takenOut: true,
    sendingOff: true,
    neverIn: false,
  },
};

const EXPECTED: Record<Choice, Record<Kind, string>> = {
  everyone: {
    admin: "yes",
    reached: "yes",
    unreached: "yes",
    takenOut: "not-allowed",
    sendingOff: "sending-off",
    neverIn: "not-found",
  },
  admins: {
    admin: "yes",
    reached: "not-allowed",
    unreached: "not-allowed",
    takenOut: "not-allowed",
    sendingOff: "sending-off",
    neverIn: "not-found",
  },
  some: {
    admin: "yes",
    reached: "yes",
    unreached: "not-allowed",
    takenOut: "not-allowed",
    sendingOff: "sending-off",
    neverIn: "not-found",
  },
};

const KINDS: Kind[] = [
  "admin",
  "reached",
  "unreached",
  "takenOut",
  "sendingOff",
  "neverIn",
];

const CASES = (["write", "react", "add", "remove"] as Asked[]).flatMap(
  (thing) =>
    (["everyone", "admins", "some"] as Choice[]).map(
      (choice) => [thing, choice] as const,
    ),
);

/** A chapter chat where `thing` is set to `choice`, with one of each kind. */
async function cast(thing: Asked, choice: Choice) {
  const writer = person("Made Up Writer");
  const who = Object.fromEntries(
    KINDS.map((kind) => [kind, person(`Made Up ${kind}`)]),
  ) as Record<Kind, Person>;
  for (const one of [writer, ...Object.values(who)]) await putMember(one);

  const lets = (kind: Kind): Thing[] => {
    if (kind === "admin")
      return ["write", "react", "add", "pin", "remove", "edit"];
    // Adding something also takes writing, so that stays open for it.
    const base: Thing[] = thing === "add" ? ["write"] : [];
    return LETS_HAS[choice][kind] ? [...base, thing] : base;
  };
  const chatId = uuid();
  const state = (version: number, out: boolean) =>
    chatOf(
      [
        seat(writer, { lets: ["write", "react"] }),
        ...KINDS.filter((kind) => kind !== "neverIn").map((kind) =>
          seat(who[kind], {
            isAdmin: kind === "admin",
            lets: lets(kind),
            ...(out &&
              kind === "takenOut" && {
                inChat: false,
                leftHow: "followed" as const,
                periods: [{ from: 1_000, until: Date.now() }],
              }),
          }),
        ),
      ],
      {
        version,
        kind: "chapter",
        settings: { ...CHAPTER_START, [thing]: choice },
      },
    );
  await putChat(chatId, state(1, false));
  const w = await connect(writer);
  const targets = {} as Record<Kind, string>;
  for (const kind of KINDS) {
    targets[kind] = (await say(w, chatId, `Made up words for ${kind}`)).id;
  }
  tick();
  await putChat(chatId, state(2, true));
  await putMember(who.sendingOff, { version: 2, maySend: false });
  return { chatId, who, targets };
}

describe("What a chapter chat's settings let each person do", () => {
  it.each(CASES)(
    "Confirm when %s is set to %s, each kind of person gets the answer the setting says",
    async (thing, choice) => {
      await settings();
      const { chatId, who, targets } = await cast(thing, choice);
      const answers = {} as Record<Kind, string>;
      for (const kind of KINDS) {
        const tab = await connect(who[kind]);
        tick();
        const command: Command =
          thing === "remove"
            ? removal(chatId, targets[kind])
            : thing === "react"
              ? {
                  type: "react",
                  requestId: uuid(),
                  chatId,
                  messageId: targets[kind],
                  emoji: "👍",
                }
              : {
                  ...sendCommand(chatId, "Made up question"),
                  ...(thing === "add" && {
                    poll: { options: ["Yes", "No"], many: false },
                  }),
                };
        const got = outcome(await tab.ask(command));
        // Polls aren't built in the service, so one that gets past the
        // permission check is answered as one it can't read.
        answers[kind] = thing === "add" && got === "bad-request" ? "yes" : got;
      }
      expect(answers).toEqual(EXPECTED[choice]);
    },
  );

  it("Confirm what someone may do changes on an open connection with the next state", async () => {
    const ana = person("Made Up Ana");
    await putMember(ana);
    const chatId = uuid();
    const state = (version: number, lets: Thing[]) =>
      chatOf([seat(ana, { lets })], {
        version,
        kind: "chapter",
        settings: { ...CHAPTER_START, write: "some" },
      });
    await putChat(chatId, state(1, []));
    const tab = await connect(ana);
    const send = async () =>
      outcome(await tab.ask(sendCommand(chatId, "Made up words")));
    expect(await send()).toBe("not-allowed");
    await putChat(chatId, state(2, ["write"]));
    expect(await send()).toBe("yes");
    await putChat(chatId, state(3, []));
    expect(await send()).toBe("not-allowed");
  });
});

// ---- Removing someone else's message ----

const SECRET_WORDS = "zzsecretzz at the north pier";

async function moderated(over: Partial<ChatState> = {}) {
  await settings();
  const [writer, mod, reader] = [
    person("Made Up Writer"),
    person("Made Up Mod"),
    person("Made Up Reader"),
  ];
  for (const one of [writer, mod, reader]) await putMember(one);
  const chatId = uuid();
  const all: Thing[] = ["write", "react", "add"];
  await putChat(
    chatId,
    chatOf(
      [
        seat(writer, { lets: all }),
        seat(mod, { lets: [...all, "remove"] }),
        seat(reader, { lets: all }),
      ],
      {
        kind: "chapter",
        settings: { ...CHAPTER_START, remove: "some" },
        ...over,
      },
    ),
  );
  const w = await connect(writer);
  const m = await connect(mod);
  const r = await connect(reader);
  const target = await say(w, chatId, SECRET_WORDS);
  // Not the last message, so nothing about the chat itself has to change.
  const after = await say(w, chatId, "Made up later words");
  return { chatId, writer, mod, reader, w, m, r, target, after };
}

const gone = (tab: Tab, messageId: string) =>
  tab.events.some(
    (event) =>
      event.type === "changed" &&
      event.messages.some((x) => x.id === messageId && x.gone === "removed"),
  );

async function remove(tab: Tab, chatId: string, messageId: string) {
  tick();
  const command = removal(chatId, messageId);
  expect(await tab.ask(command)).toEqual({
    type: "done",
    requestId: command.requestId,
  });
}

/**
 * What was sent, as text, without the lists of who's in the chat: its first few
 * people and all of them name the remover as anyone in it.
 */
const withoutPeople = (events: MessagesEvent[]) =>
  JSON.stringify(events, (key, value) =>
    key === "first" || key === "people" ? undefined : value,
  );

/** The changes sent, with every id and time alike. */
const shapeOf = (events: MessagesEvent[]) =>
  JSON.parse(
    JSON.stringify(
      events.filter((event) => event.type === "changed"),
      (_key, value) =>
        typeof value === "number"
          ? 0
          : typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)
            ? "id"
            : value,
    ),
  ) as unknown[];

describe("Removing someone else's message", () => {
  it("Confirm everyone sees it removed, without its words or reactions, and nothing sent says who did it or whether it was reported", async () => {
    const c = await moderated();
    await c.r.ask({
      type: "react",
      requestId: uuid(),
      chatId: c.chatId,
      messageId: c.target.id,
      emoji: "👍",
    });
    for (const tab of [c.w, c.m, c.r]) await tab.caughtUp();
    const from = [c.w, c.m, c.r].map((tab) => tab.events.length);

    await remove(c.m, c.chatId, c.target.id);
    for (const [i, tab] of [c.w, c.m, c.r].entries()) {
      await until(() => gone(tab, c.target.id), `${tab.who.name} is told`);
      await tab.caughtUp();
      const since = withoutPeople(tab.events.slice(from[i]));
      expect(since).not.toContain(c.mod.memberId);
      expect(since).not.toContain("zzsecretzz");
      expect(since.toLowerCase()).not.toContain("report");
      const opened = await openChat(tab, c.chatId);
      const item = opened.items.find((x) => x.id === c.target.id)!;
      expect(item).toMatchObject({
        gone: "removed",
        text: "",
        reactions: [],
        from: c.writer.memberId,
      });
      expect(JSON.stringify(item)).not.toContain(c.mod.memberId);
      expect(opened.items.filter((x) => x.kind === "line")).toEqual([]);
    }
    const removed = shapeOf(c.r.events.slice(from[2]));

    // Apart from saying "removed", it's what its writer deleting one sends.
    const own = await say(c.w, c.chatId, "Made up words to delete");
    await say(c.w, c.chatId, "Made up later words");
    await c.r.caughtUp();
    const before = c.r.events.length;
    tick();
    await done(c.w, deletion(c.chatId, own.id));
    await c.r.caughtUp();
    const deleted = shapeOf(c.r.events.slice(before));
    expect(removed).toEqual(
      JSON.parse(JSON.stringify(deleted).replaceAll('"deleted"', '"removed"')),
    );
  });

  it("Confirm HQ is told once who removed it and when, never what it said, and removing it again is done and tells HQ nothing more", async () => {
    const c = await moderated();
    await remove(c.m, c.chatId, c.target.id);
    const at = Date.now();
    await run(at + MINUTE);
    await until(() => calls.length === 1, "the call to HQ");
    expect(calls[0]!.signed).toBe(true);
    expect(calls[0]!.body).toEqual({
      key: expect.any(String),
      chatId: c.chatId,
      byMemberId: c.mod.memberId,
      at,
    });

    await remove(c.m, c.chatId, c.target.id);
    await run(Date.now() + DAY);
    expect(calls).toHaveLength(1);

    // Once HQ has it, no row kept about the message says who removed it.
    const rows = Object.values(await everything())
      .flat()
      .map((row) => JSON.stringify(row))
      .filter((row) => row.includes(c.target.id));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).not.toContain(c.mod.memberId);
  });

  it("Confirm while HQ can't write the audit entry the service tries again with the same key, through a restart, until it's answered", async () => {
    const c = await moderated();
    answer = () => new Response(null, { status: 500 });
    await remove(c.m, c.chatId, c.target.id);
    const at = Date.now();
    await run(at + MINUTE);
    await until(() => calls.length >= 1, "the first try");
    await evictDurableObject(chapter());
    const tries = calls.length;
    await run(Date.now() + HOUR);
    await until(() => calls.length > tries, "another try");

    answer = () => Response.json({ ok: true });
    const failed = calls.length;
    await run(Date.now() + 7 * HOUR);
    await until(() => calls.length === failed + 1, "the try that's answered");
    await run(Date.now() + DAY);
    expect(calls).toHaveLength(failed + 1);
    expect(new Set(calls.map((x) => x.body.key)).size).toBe(1);
    for (const call of calls) expect(call.body).toEqual(calls[0]!.body);
    expect(calls[0]!.body.at).toBe(at);
  });

  it("Confirm its words are kept 14 days, as a deleted message's are, then erased", async () => {
    const c = await moderated();
    await remove(c.m, c.chatId, c.target.id);
    const at = Date.now();
    expect(await savedWith("zzsecretzz")).toBe(1);
    await run(at + 14 * DAY - MINUTE);
    expect(await savedWith("zzsecretzz")).toBe(1);
    await run(at + 14 * DAY + MINUTE);
    expect(await savedWith("zzsecretzz")).toBe(0);
  });

  it("Confirm your own message can't be removed this way, not even by a group admin", async () => {
    const c = await moderated();
    const mine = await say(c.m, c.chatId, "Made up words of my own");
    expect(outcome(await c.m.ask(removal(c.chatId, mine.id)))).toBe(
      "not-allowed",
    );
  });

  it("Confirm a message someone can't read is answered as gone", async () => {
    const c = await moderated();
    const late = person("Made Up Late");
    await putMember(late);
    tick();
    await putChat(
      c.chatId,
      chatOf(
        [
          seat(c.writer),
          seat(late, {
            isAdmin: true,
            periods: [{ from: Date.now(), until: null }],
          }),
        ],
        { version: 2, kind: "chapter", settings: CHAPTER_START },
      ),
    );
    const tab = await connect(late);
    expect(outcome(await tab.ask(removal(c.chatId, c.target.id)))).toBe("gone");
    expect(await savedWith("zzsecretzz")).toBe(1);
    await run(Date.now() + DAY);
    expect(calls).toEqual([]);
  });

  it.each(["group", "event", "direct"] as const)(
    "Confirm nobody can remove someone else's message in a %s chat",
    async (kind) => {
      await settings();
      const [writer, admin] = [person(), person()];
      for (const one of [writer, admin]) await putMember(one);
      const chatId = uuid();
      await putChat(
        chatId,
        chatOf([seat(writer), seat(admin, { isAdmin: true })], {
          kind,
          ...(kind === "direct" && { name: null }),
          ...(kind === "event" && {
            event: { kind: "event" as const, id: uuid() },
          }),
        }),
      );
      const w = await connect(writer);
      const a = await connect(admin);
      const target = await say(w, chatId, SECRET_WORDS);
      expect(outcome(await a.ask(removal(chatId, target.id)))).toBe(
        "not-allowed",
      );
      expect(
        (await openChat(a, chatId)).items.find((x) => x.id === target.id),
      ).toMatchObject({ gone: null, text: SECRET_WORDS });
      await run(Date.now() + DAY);
      expect(calls).toEqual([]);
    },
  );
});
