// HQ's signed calls about reports: what the copy of a reported message holds and
// who may have it, taking a reported message off every screen, and what's kept
// for how long.
import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  type CallBody,
  type Line,
} from "../../../../lib/messages/contract.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  connect,
  everything,
  inObject,
  person,
  putMember,
  request,
  SECRETS,
  sendCommand,
  signed,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  HOUR,
  list,
  MINUTE,
  newChat,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
  type Said,
} from "./helpers.ts";
import {
  allChanges,
  deletion,
  done,
  editTo,
  reactWith,
  settled,
  shownIn,
} from "./changing.ts";

beforeEach(begin);
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const DAY = 24 * HOUR;
/** How long after a deletion or removal the words can still be reported. */
const KEPT = 14 * DAY;

const [ana, ben, me] = [
  person("Made Up Ana"),
  person("Made Up Ben"),
  person("Made Up Reporter"),
];

// ---- HQ's calls ----

/** A signed call that has to be answered, and its answer. */
async function answerTo(response: Response, what: string): Promise<unknown> {
  const text = await response.text();
  expect(response.status, `${what}: ${text}`).toBe(200);
  return JSON.parse(text);
}

async function report(
  chatId: string,
  messageId: string | null,
  reporter: Person,
): Promise<unknown> {
  const body: CallBody<"report"> = {
    reportId: uuid(),
    messageId,
    reporterId: reporter.memberId,
    photoId: null,
  };
  return answerTo(
    await signed("POST", callPath("report", chatId), body),
    "report",
  );
}

const removeReported = async (
  chatId: string,
  messageId: string,
  reportId: string = uuid(),
): Promise<unknown> =>
  answerTo(
    await signed("POST", callPath("remove-reported", chatId), {
      reportId,
      messageId,
    }),
    "remove-reported",
  );

/** A call with no body, signed as HQ signs one. */
async function bodiless(method: "GET" | "DELETE", path: string) {
  const headers = await signCall(
    SECRETS,
    { method, path, body: "" },
    Date.now(),
  );
  return request(method, path, undefined, headers);
}

// ---- What a copy holds ----

/** A message as a report's copy has it: these fields and no others. */
const copied = (message: Said, from: Person, over: object = {}) => ({
  id: message.id,
  from: from.memberId,
  at: message.at,
  text: message.text,
  earlier: [] as { text: string; until: number }[],
  gone: null as "deleted" | "removed" | null,
  eventId: null as string | null,
  poll: null,
  files: [],
  ...over,
});

/** One that's gone and past keeping: its place, and nothing it said. */
const erased = (message: Said, from: Person, gone: "deleted" | "removed") =>
  copied(message, from, { text: "", gone });

const found = (...messages: ReturnType<typeof copied>[]) => ({
  found: true,
  messages,
});

const NOT_FOUND = { found: false, messages: [] };

// ---- Setting up ----

/** Ana, Ben and the reporter, with a tab each for the two who write. */
async function threeInAGroup() {
  const chatId = await newChat([ana, ben, me]);
  return { chatId, a: await connect(ana), b: await connect(ben) };
}

/** Sends this many, each a second after the last. */
async function sayMany(
  tab: Tab,
  chatId: string,
  count: number,
  what = "Message",
): Promise<Said[]> {
  const said: Said[] = [];
  for (let i = 1; i <= count; i += 1) {
    said.push(await say(tab, chatId, `${what} number ${i}`));
  }
  return said;
}

/** A message with an event shared in it. */
async function sayWithEvent(
  tab: Tab,
  chatId: string,
  text: string,
  event: string,
): Promise<Said> {
  tick();
  const command = { ...sendCommand(chatId, text), event };
  const answer = await tab.ask(command);
  expect(answer).toMatchObject({ type: "sent" });
  const { n, at } = answer as { type: "sent"; n: number; at: number };
  return { id: command.messageId, n, at, text };
}

/** A gray line, saved in the chat at the time it is now. */
async function grayLine(chatId: string): Promise<string> {
  tick();
  const line: Line = {
    key: `made-up-line-${uuid()}`,
    at: Date.now(),
    what: "described",
  };
  await putChat(chatId, chatOf([], { version: 0 }), [line]);
  return line.key;
}

type Stay = { from: number; until: number | null };

/** HQ's next state: Ana and Ben as before, and the reporter in it only then. */
const stays = (
  chatId: string,
  periods: Stay[],
  leftHow: "left" | "removed" = "removed",
) => {
  const inChat = periods.at(-1)!.until === null;
  return putChat(
    chatId,
    chatOf(
      [
        seat(ana),
        seat(ben),
        seat(me, { periods, inChat, leftHow: inChat ? null : leftHow }),
      ],
      { version: 2 },
    ),
  );
};

/** Moves the clock to exactly this moment. */
const goTo = (at: number) => tick(at - Date.now());

// ---- The copy ----

describe("The copy of a reported message", () => {
  it("Confirm reporting a message copies it and the 10 before it, oldest first, with gray lines left out", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const said = await sayMany(a, chatId, 6);
    await grayLine(chatId);
    said.push(...(await sayMany(a, chatId, 6, "Later")));
    await grayLine(chatId);
    said.push(...(await sayMany(a, chatId, 2, "Last")));

    // 10 messages before it, not 10 rows.
    expect(await report(chatId, said[12].id, me)).toEqual(
      found(...said.slice(2, 13).map((one) => copied(one, ana))),
    );
    expect(await report(chatId, said[3].id, me)).toEqual(
      found(...said.slice(0, 4).map((one) => copied(one, ana))),
    );
    expect(await report(chatId, said[0].id, me)).toEqual(
      found(copied(said[0], ana)),
    );
  });

  it("Confirm the copy has each message's earlier wording and the event shared in it, and no reactions", async () => {
    startClock();
    const { chatId, a, b } = await threeInAGroup();
    const eventId = uuid();
    const shared = await sayWithEvent(a, chatId, "Come to this", eventId);
    const edited = await say(b, chatId, "First wording");
    await done(a, reactWith(chatId, edited.id, "👍"));
    tick(MINUTE);
    const firstEdit = Date.now();
    await done(b, editTo(chatId, edited.id, "Second wording"));
    tick(MINUTE);
    const secondEdit = Date.now();
    await done(b, editTo(chatId, edited.id, "Third wording"));

    expect(await report(chatId, edited.id, me)).toEqual(
      found(
        copied(shared, ana, { eventId }),
        copied(edited, ben, {
          text: "Third wording",
          earlier: [
            { text: "First wording", until: firstEdit },
            { text: "Second wording", until: secondEdit },
          ],
        }),
      ),
    );
  });

  it("Confirm someone who is out of a chat reports a message as it was worded when they left, with no later edit in the copy", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const message = await say(a, chatId, "First wording");
    tick();
    const editBefore = Date.now();
    await done(a, editTo(chatId, message.id, "Second wording"));
    tick();
    await stays(chatId, [{ from: 1_000, until: Date.now() }], "left");
    tick();
    const editAfter = Date.now();
    await done(a, editTo(chatId, message.id, "Third wording"));

    const first = { text: "First wording", until: editBefore };
    expect(await report(chatId, message.id, me)).toEqual(
      found(copied(message, ana, { text: "Second wording", earlier: [first] })),
    );
    // Someone still in the chat reports it as it is now.
    expect(await report(chatId, message.id, ben)).toEqual(
      found(
        copied(message, ana, {
          text: "Third wording",
          earlier: [first, { text: "Second wording", until: editAfter }],
        }),
      ),
    );
  });

  it("Confirm the copy includes messages from someone the reporter blocked", async () => {
    startClock();
    const chatId = await newChat(
      [ana, ben, me],
      {},
      { [me.memberId]: { blocked: [ana.memberId] } },
    );
    const a = await connect(ana);
    const b = await connect(ben);
    const first = await say(a, chatId, "From the one they blocked");
    const second = await say(b, chatId, "From someone else");
    const third = await say(a, chatId, "Blocked again");

    expect(await report(chatId, third.id, me)).toEqual(
      found(copied(first, ana), copied(second, ben), copied(third, ana)),
    );
  });

  it("Confirm a copy from one chat holds nothing from another written in at the same time", async () => {
    startClock();
    const one = await newChat([ana, ben, me]);
    const two = await newChat([ana, ben, me]);
    const a = await connect(ana);
    const b = await connect(ben);
    const inOne: Said[] = [];
    const inTwo: Said[] = [];
    for (let i = 1; i <= 7; i += 1) {
      inOne.push(await say(a, one, `Chat one, ${i}`));
      inTwo.push(await say(b, two, `Chat two, ${i}`));
    }

    expect(await report(one, inOne[6].id, me)).toEqual(
      found(...inOne.map((said) => copied(said, ana))),
    );
    expect(await report(two, inTwo[3].id, me)).toEqual(
      found(...inTwo.slice(0, 4).map((said) => copied(said, ben))),
    );
    expect(await report(one, inTwo[3].id, me)).toEqual(NOT_FOUND);
    expect(await report(two, inOne[3].id, me)).toEqual(NOT_FOUND);
  });
});

// ---- Only what the reporter could read ----

describe("Who may report what", () => {
  it("Confirm someone who joined late gets nothing from before, even within the 10", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const before = await sayMany(a, chatId, 5, "Before them");
    tick();
    const joined = Date.now();
    await stays(chatId, [{ from: joined, until: null }]);
    const since = await sayMany(a, chatId, 3, "Since");

    expect(await report(chatId, since[2].id, me)).toEqual(
      found(...since.map((one) => copied(one, ana))),
    );
    for (const one of before) {
      expect(await report(chatId, one.id, me), one.text).toEqual(NOT_FOUND);
    }
  });

  for (const leftHow of ["left", "removed"] as const) {
    it(`Confirm someone who ${leftHow === "left" ? "left" : "was removed"} can report what they could read then, and nothing sent after`, async () => {
      startClock();
      const { chatId, a } = await threeInAGroup();
      const had = await sayMany(a, chatId, 3, "While there");
      tick();
      await stays(chatId, [{ from: 1_000, until: Date.now() }], leftHow);
      const after = await sayMany(a, chatId, 3, "After they went");

      expect(await report(chatId, had[2].id, me)).toEqual(
        found(...had.map((one) => copied(one, ana))),
      );
      for (const one of after) {
        expect(await report(chatId, one.id, me), one.text).toEqual(NOT_FOUND);
      }
    });
  }

  it("Confirm someone who came back gets a copy with nothing from while they were out, and 10 before it that they could read", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const first = await sayMany(a, chatId, 8, "First stay");
    tick();
    const out = Date.now();
    const missed = await sayMany(a, chatId, 5, "While out");
    tick();
    const back = Date.now();
    const second = await sayMany(a, chatId, 5, "Second stay");
    await stays(chatId, [
      { from: 1_000, until: out },
      { from: back, until: null },
    ]);

    const had = [...first, ...second];
    expect(await report(chatId, second[4].id, me)).toEqual(
      found(...had.slice(-11).map((one) => copied(one, ana))),
    );
    for (const one of missed) {
      expect(await report(chatId, one.id, me), one.text).toEqual(NOT_FOUND);
    }
  });

  it("Confirm a period takes in a message sent the moment it starts and leaves out one sent the moment it ends", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const said = await sayMany(a, chatId, 8);
    const [before, start, inside, ended, between, again, later] = said;
    await stays(chatId, [
      { from: start.at, until: ended.at },
      // One millisecond too late for the message sent just before.
      { from: between.at + 1, until: later.at + 1 },
    ]);
    const all = (...messages: Said[]) =>
      found(...messages.map((one) => copied(one, ana)));

    expect(await report(chatId, start.id, me)).toEqual(all(start));
    expect(await report(chatId, inside.id, me)).toEqual(all(start, inside));
    expect(await report(chatId, again.id, me)).toEqual(
      all(start, inside, again),
    );
    expect(await report(chatId, later.id, me)).toEqual(
      all(start, inside, again, later),
    );
    for (const one of [before, ended, between, said[7]]) {
      expect(await report(chatId, one.id, me), one.text).toEqual(NOT_FOUND);
    }
  });

  it("Confirm a message that can't be seen or isn't there, a gray line, and a chat they were never in are all answered the same way", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const elsewhere = await newChat([ana, ben]);
    const mine = await newChat([me, ben]);
    const message = await say(a, chatId, "Readable here");
    const other = await say(a, elsewhere, "Never theirs");
    const line = await grayLine(chatId);
    const outsider = person("Made Up Outsider");
    await putMember(outsider);

    for (const [what, chat, id, who] of [
      ["a message in another chat", chatId, other.id, me],
      ["their chat, another chat's message", mine, message.id, me],
      ["a message that doesn't exist", chatId, uuid(), me],
      ["a gray line's key", chatId, line, me],
      ["a chat they were never in", elsewhere, other.id, me],
      ["an outsider", chatId, message.id, outsider],
      ["someone never heard of", chatId, message.id, person()],
      ["a chat that doesn't exist", uuid(), message.id, me],
    ] as const) {
      expect(await report(chat, id, who), what).toEqual(NOT_FOUND);
    }
  });
});

// ---- Deleted and removed ----

describe("A deleted or removed message", () => {
  it("Confirm it can be reported with its words for 14 days, then is not found and stays among the 10 as gone with nothing it said", async () => {
    startClock();
    const { chatId, a, b } = await threeInAGroup();
    const eventId = uuid();
    const deleted = await sayWithEvent(
      a,
      chatId,
      "Kumquat before deleting",
      eventId,
    );
    const removed = await sayWithEvent(
      b,
      chatId,
      "Persimmon before removing",
      eventId,
    );
    const later = await say(a, chatId, "Still here");
    tick(MINUTE);
    const editedAt = Date.now();
    await done(a, editTo(chatId, deleted.id, "Zebrawood deleted"));
    await done(b, editTo(chatId, removed.id, "Vantablack removed"));
    tick();
    const goneAt = Date.now();
    await done(a, deletion(chatId, deleted.id));
    expect(await removeReported(chatId, removed.id)).toEqual({ removed: true });

    const kept = [
      copied(deleted, ana, {
        text: "Zebrawood deleted",
        earlier: [{ text: "Kumquat before deleting", until: editedAt }],
        gone: "deleted",
        eventId,
      }),
      copied(removed, ben, {
        text: "Vantablack removed",
        earlier: [{ text: "Persimmon before removing", until: editedAt }],
        gone: "removed",
        eventId,
      }),
    ];
    const without = found(
      erased(deleted, ana, "deleted"),
      erased(removed, ben, "removed"),
      copied(later, ana),
    );

    goTo(goneAt + KEPT - 1);
    expect(await report(chatId, deleted.id, me)).toEqual(found(kept[0]));
    expect(await report(chatId, removed.id, me)).toEqual(found(...kept));
    expect(await report(chatId, later.id, me)).toEqual(
      found(...kept, copied(later, ana)),
    );

    // 14 days to the millisecond, with nothing erased yet.
    goTo(goneAt + KEPT);
    expect(await report(chatId, deleted.id, me)).toEqual(NOT_FOUND);
    expect(await report(chatId, removed.id, me)).toEqual(NOT_FOUND);
    expect(await report(chatId, later.id, me)).toEqual(without);

    expect(await runDurableObjectAlarm(chapter())).toBe(true);
    const held = JSON.stringify(await everything());
    for (const word of ["Kumquat", "Persimmon", "Zebrawood", "Vantablack"]) {
      expect(held, word).not.toContain(word);
    }
    expect(await report(chatId, later.id, me)).toEqual(without);
    expect(await report(chatId, removed.id, me)).toEqual(NOT_FOUND);
  });

  it("Confirm someone who has since left can report a message deleted after they went", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const message = await say(a, chatId, "Sent while they were in");
    tick();
    await stays(chatId, [{ from: 1_000, until: Date.now() }], "left");
    tick(MINUTE);
    await done(a, deletion(chatId, message.id));

    expect(await report(chatId, message.id, me)).toEqual(
      found(copied(message, ana, { gone: "deleted" })),
    );
  });
});

// ---- A report about the group itself ----

describe("A report about a group itself", () => {
  it("Confirm it's found with no messages for someone who knows of the chat, and not found for anyone else", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    await say(a, chatId, "Something was written");
    tick();
    await stays(chatId, [{ from: 1_000, until: Date.now() }], "left");
    const outsider = person("Made Up Outsider");
    await putMember(outsider);

    expect(await report(chatId, null, ana)).toEqual(found());
    expect(await report(chatId, null, me), "after leaving").toEqual(found());
    expect(await report(chatId, null, outsider)).toEqual(NOT_FOUND);
    expect(await report(uuid(), null, ana)).toEqual(NOT_FOUND);
  });

  it("Confirm a group nobody has written in is found only for whoever started it", async () => {
    startClock();
    const chatId = await newChat([ana, ben, me], { startedBy: ana.memberId });

    expect(await report(chatId, null, ana)).toEqual(found());
    expect(await report(chatId, null, ben)).toEqual(NOT_FOUND);

    tick();
    await stays(chatId, [{ from: 1_000, until: Date.now() }], "left");
    const a = await connect(ana);
    await say(a, chatId, "Written only after they went");
    expect(await report(chatId, null, me), "never knew of it").toEqual(
      NOT_FOUND,
    );
    expect(await report(chatId, null, ben)).toEqual(found());
  });
});

// ---- Reporting changes nothing ----

it("Confirm reporting tells no tab anything, changes no row and keeps nothing", async () => {
  startClock();
  const { chatId, a, b } = await threeInAGroup();
  const mine = await connect(me);
  const message = await say(a, chatId, "About to be reported");
  await settled(a, b, mine);
  const tabs = [a, b, mine];
  const heard = tabs.map((tab) => tab.events.length);
  const before = await everything();

  const copy = found(copied(message, ana));
  expect(await report(chatId, message.id, me)).toEqual(copy);
  expect(await report(chatId, message.id, me), "again").toEqual(copy);
  expect(await report(chatId, null, me)).toEqual(found());
  expect(await report(chatId, uuid(), me)).toEqual(NOT_FOUND);

  expect(await everything()).toEqual(before);
  await settled(...tabs);
  // Each tab has heard only the answer that settled it.
  expect(tabs.map((tab) => tab.events.length)).toEqual(
    heard.map((count) => count + 1),
  );
});

// ---- Removing a reported message ----

describe("Removing a reported message", () => {
  it("Confirm it goes from every screen, people who left and could read it included, and nothing says who removed it or why", async () => {
    startClock();
    const [left, early, late] = [
      person("Made Up Leaver"),
      person("Made Up Early Leaver"),
      person("Made Up Latecomer"),
    ];
    const everyone = [ana, ben, left, early, late];
    for (const one of everyone) await putMember(one);
    const chatId = uuid();
    await putChat(chatId, chatOf([ana, ben, left, early].map((p) => seat(p))));
    const a = await connect(ana);
    const out = (who: Person, until: number) =>
      seat(who, {
        inChat: false,
        leftHow: "removed",
        periods: [{ from: 1_000, until }],
      });
    tick();
    const earlySeat = out(early, Date.now());
    await putChat(
      chatId,
      chatOf([seat(ana), seat(ben), seat(left), earlySeat], { version: 2 }),
    );
    const message = await say(a, chatId, "Something reported");
    const b = await connect(ben);
    await done(b, reactWith(chatId, message.id, "😮"));
    tick();
    const leftSeat = out(left, Date.now());
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          leftSeat,
          earlySeat,
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 3 },
      ),
    );

    const laptop = await connect(ana);
    const could = [a, b, laptop, await connect(left)];
    const couldNot = [await connect(early), await connect(late)];
    await settled(...could, ...couldNot);
    const heard = could.map((tab) => tab.events.length);
    tick(HOUR);

    expect(await removeReported(chatId, message.id)).toEqual({ removed: true });

    await settled(...could, ...couldNot);
    const removedView = {
      kind: "message",
      id: message.id,
      chatId,
      n: message.n,
      at: message.at,
      from: ana.memberId,
      text: "",
      gone: "removed",
      editedAt: null,
      hidden: false,
      silent: false,
      replyTo: null,
      mentions: [],
      files: [],
      card: null,
      poll: null,
      reactions: [],
    };
    for (const [i, tab] of could.entries()) {
      // One event, of the kind any change sends, and the answer that settled it.
      const since = tab.events
        .slice(heard[i])
        .filter((event) => event.type !== "refused");
      expect(since, tab.who.name).toEqual([
        {
          type: "changed",
          chatId,
          messages: [removedView],
          chat: expect.objectContaining({
            chatId,
            last: expect.objectContaining({
              id: message.id,
              text: "",
              gone: "removed",
            }),
          }),
          people: null,
        },
      ]);
    }
    expect(allChanges(...couldNot)).toEqual([]);

    await evictDurableObject(chapter());
    for (const who of [ana, ben, left]) {
      const tab = await connect(who);
      expect(await shownIn(tab, chatId, message.id), who.name).toEqual(
        removedView,
      );
      expect((await list(tab)).chats[0].last, who.name).toMatchObject({
        text: "",
        gone: "removed",
      });
      expect(
        (await openChat(tab, chatId)).items.map((item) => item.id),
        "no line is added about it",
      ).toEqual([message.id]);
    }
  });

  it("Confirm removing what's already deleted or removed, another chat's message, a gray line or nothing at all answers false and changes and sends nothing", async () => {
    startClock();
    const { chatId, a, b } = await threeInAGroup();
    const elsewhere = await newChat([ana, ben]);
    const deleted = await say(a, chatId, "Deleted by its writer");
    const removed = await say(a, chatId, "Removed already");
    const other = await say(a, elsewhere, "In the other chat");
    const line = await grayLine(chatId);
    await done(a, deletion(chatId, deleted.id));
    expect(await removeReported(chatId, removed.id)).toEqual({ removed: true });
    await settled(a, b);
    const told = allChanges(a, b).length;
    const before = await everything();
    tick(MINUTE);

    for (const [what, chat, id] of [
      ["a deleted message", chatId, deleted.id],
      ["a removed message", chatId, removed.id],
      ["another chat's message", chatId, other.id],
      ["a gray line", chatId, line],
      ["a message that doesn't exist", chatId, uuid()],
      ["a chat that doesn't exist", uuid(), other.id],
    ]) {
      expect(await removeReported(chat, id), what).toEqual({ removed: false });
    }

    expect(await everything()).toEqual(before);
    await settled(a, b);
    expect(allChanges(a, b)).toHaveLength(told);
    expect(await shownIn(a, elsewhere, other.id)).toMatchObject({
      text: other.text,
      gone: null,
    });
  });
});

it("Confirm the same report asking again is told its message was removed and nobody is told twice, until the report is deleted or the words are erased", async () => {
  startClock();
  const { chatId, a, b } = await threeInAGroup();
  const first = await say(a, chatId, "Reported, then the report goes");
  const second = await say(a, chatId, "Reported, then the words go");
  const [one, two] = [uuid(), uuid()];
  for (const [message, reportId] of [
    [first, one],
    [second, two],
  ] as const) {
    expect(await removeReported(chatId, message.id, reportId)).toEqual({
      removed: true,
    });
  }
  await settled(a, b);
  const told = allChanges(a, b).length;
  const before = await everything();
  tick(MINUTE);

  expect(await removeReported(chatId, first.id, one)).toEqual({
    removed: true,
  });
  expect(await removeReported(chatId, first.id, two)).toEqual({
    removed: false,
  });
  expect(await everything()).toEqual(before);
  await settled(a, b);
  expect(allChanges(a, b)).toHaveLength(told);

  await answerTo(
    await bodiless("DELETE", callPath("delete-report", one)),
    "delete-report",
  );
  expect(await removeReported(chatId, first.id, one)).toEqual({
    removed: false,
  });
  expect(await removeReported(chatId, second.id, two)).toEqual({
    removed: true,
  });

  tick(KEPT);
  expect(await runDurableObjectAlarm(chapter())).toBe(true);
  expect(await removeReported(chatId, second.id, two)).toEqual({
    removed: false,
  });
});

// ---- Files ----

describe("Calls about the files of a report that has none", () => {
  it("Confirm no report is listed as having files, and deleting one answers that it's done, however often", async () => {
    startClock();
    const { chatId, a } = await threeInAGroup();
    const message = await say(a, chatId, "Reported, a message with no files");
    const reportId = uuid();
    await answerTo(
      await signed("POST", callPath("report", chatId), {
        reportId,
        messageId: message.id,
        reporterId: me.memberId,
      }),
      "report",
    );
    const listed = async () =>
      answerTo(await bodiless("GET", callPath("reports")), "reports");

    expect(await listed()).toEqual({ reportIds: [] });
    for (const id of [reportId, reportId, uuid()]) {
      expect(
        await answerTo(
          await bodiless("DELETE", callPath("delete-report", id)),
          "delete-report",
        ),
      ).toEqual({ ok: true });
    }
    expect(await listed()).toEqual({ reportIds: [] });
  });

  it("Confirm asking for addresses answers each file asked for once, with none", async () => {
    startClock();
    const [one, two] = [uuid(), uuid()];

    const answer = (await answerTo(
      await signed("POST", callPath("report-links", uuid()), {
        fileIds: [one, two, one],
      }),
      "report-links",
    )) as { files: { id: string }[] };

    const byId = (a: { id: string }, b: { id: string }) =>
      a.id.localeCompare(b.id);
    expect({ ...answer, files: [...answer.files].sort(byId) }).toEqual({
      files: [
        { id: one, addresses: null },
        { id: two, addresses: null },
      ].sort(byId),
    });
  });
});

// ---- Signing and logs ----

it("Confirm each of the five calls about reports is answered when signed and refused when not", async () => {
  startClock();
  const { chatId, a } = await threeInAGroup();
  const message = await say(a, chatId, "Not to be read unsigned");
  const calls = [
    [
      "POST",
      callPath("report", chatId),
      { reportId: uuid(), messageId: message.id, reporterId: me.memberId },
    ],
    [
      "POST",
      callPath("remove-reported", chatId),
      { reportId: uuid(), messageId: message.id },
    ],
    ["POST", callPath("report-links", uuid()), { fileIds: [uuid()] }],
    ["DELETE", callPath("delete-report", uuid()), null],
    ["GET", callPath("reports"), null],
  ] as const;

  const before = await everything();
  for (const [method, path, body] of calls) {
    const unsigned = await request(
      method,
      path,
      body === null ? undefined : JSON.stringify(body),
    );
    expect(unsigned.status, `${method} ${path}`).toBe(401);
    expect(await unsigned.text(), `${method} ${path}`).toBe("");
  }
  expect(await everything()).toEqual(before);

  for (const [method, path, body] of calls) {
    const response =
      method === "POST"
        ? await signed(method, path, body)
        : await bodiless(method, path);
    await answerTo(response, `${method} ${path}`);
  }
});

it("Confirm the calls about reports log nothing anyone wrote, a removal that fails included", async () => {
  startClock();
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      lines.push(
        args
          .map((one) =>
            one instanceof Error
              ? `${one.message} ${one.stack} ${String(one.cause)}`
              : JSON.stringify(one),
          )
          .join(" "),
      );
    });
  }
  // The object writes to the console this test is listening to.
  await inObject(() => console.log("made-up-canary"));
  expect(lines.join("\n")).toContain("made-up-canary");

  const { chatId, a, b } = await threeInAGroup();
  const words = "The password is under the zebrawood bench";
  const message = await say(a, chatId, words);
  await done(a, editTo(chatId, message.id, `${words}, the kumquat one`));
  await report(chatId, message.id, me);
  await report(uuid(), message.id, me);

  // A save that fails, with an error whose message holds what was being saved,
  // on lines written like the ones that say where in the code it happened.
  await inObject((state) => {
    state.storage.sql.exec(
      `CREATE TRIGGER made_up_failure BEFORE UPDATE ON messages
       BEGIN SELECT RAISE(ABORT, 'made-up failure saving ${words}\n    at kumquat (${ana.name}:1:1)\n    at ${words}'); END`,
    );
  });
  await settled(a, b);
  const failed = await signed("POST", callPath("remove-reported", chatId), {
    reportId: uuid(),
    messageId: message.id,
  });
  expect(failed.status).toBe(503);
  expect(await failed.text()).toBe("");
  await inObject((state) => {
    state.storage.sql.exec("DROP TRIGGER made_up_failure");
  });
  await settled(a, b);
  expect(allChanges(b), "nothing is sent for one that failed").toHaveLength(1);
  expect(await shownIn(b, chatId, message.id)).toMatchObject({ gone: null });
  expect(await removeReported(chatId, message.id)).toEqual({ removed: true });

  const log = lines.join("\n");
  for (const secret of ["zebrawood", "kumquat", ana.name, me.name]) {
    expect(log).not.toContain(secret);
  }
});
