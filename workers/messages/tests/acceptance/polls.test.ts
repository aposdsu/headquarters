// Polls: sending one, voting, who voted, ending one, who may, and what becomes
// of the votes.
import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callPath } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  connect,
  everything,
  inObject,
  person,
  putMember,
  putSettings,
  savedWith,
  sendCommand,
  signed,
  uuid,
  type Person,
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
  SECOND,
  startClock,
  tick,
} from "./helpers.ts";
import {
  allChanges,
  barred,
  changesOf,
  deletion,
  done,
  editTo,
  latest,
  refused,
  settled,
  shownIn,
} from "./changing.ts";
import {
  ask,
  ending,
  pollMessage,
  tally,
  vote,
  voters,
  whoVoted,
} from "./polling.ts";

beforeEach(begin);
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const DAY = 24 * HOUR;
const FOOD = ["Tacos", "Pho", "Pizza"];

const ids = (...people: Person[]) => people.map((one) => one.memberId).sort();

const four = () =>
  [
    person("Made Up Ana"),
    person("Made Up Ben"),
    person("Made Up Cam"),
    person("Made Up Dee"),
  ] as const;

/** Three people in a group, a tab each, and a poll of Ana's. */
async function polled(many = false) {
  startClock();
  const [ana, ben, cam] = four();
  const chatId = await newChat([ana, ben, cam]);
  const [a, b, c] = [
    await connect(ana),
    await connect(ben),
    await connect(cam),
  ];
  const poll = await ask(a, chatId, "Where should we eat?", FOOD, many);
  return { ana, ben, cam, chatId, a, b, c, poll };
}

/** The votes kept of one message, read from the table. */
const kept = async (messageId: string) =>
  (((await everything()).votes ?? []) as { message_id: string }[]).filter(
    (row) => row.message_id === messageId,
  );

describe("Sending a poll", () => {
  it("Confirm a poll arrives with its question and options and no votes, and reads the same in the list and a quote", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    const poll = await ask(a, chatId, "Where should we eat?", FOOD);
    const fresh = {
      options: FOOD.map((text) => ({ text, votes: 0 })),
      many: false,
      voters: 0,
      yours: [],
      endedAt: null,
    };

    const live = await b.next("message", (e) => e.item.id === poll.id);
    expect(live.item).toMatchObject({ text: poll.text, poll: fresh });
    await evictDurableObject(chapter());
    const again = await connect(ben);
    expect(await shownIn(again, chatId, poll.id)).toMatchObject({
      poll: fresh,
    });
    expect((await list(again)).chats[0].last).toMatchObject({
      text: poll.text,
      poll: fresh,
    });

    tick();
    const reply = { ...sendCommand(chatId, "Tacos"), replyTo: poll.id };
    expect(await again.ask(reply)).toMatchObject({ type: "sent" });
    expect(await shownIn(again, chatId, reply.messageId)).toMatchObject({
      replyTo: { state: "shown", text: poll.text, holds: { poll: true } },
    });
  });

  it("Confirm a poll takes 2 to 10 options and refuses an empty or too long question, too few or too many options, a blank one, two the same and one too long", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const ten = Array.from({ length: 10 }, (_, i) => `Option ${i}`);

    await ask(a, chatId, "q".repeat(200), ["a".repeat(80), "b"]);
    await ask(a, chatId, "Ten?", ten, true);
    const before = await everything();

    for (const [what, question, why] of [
      ["no question", "", "empty"],
      ["a blank question", "   ", "empty"],
      ["a question too long", "q".repeat(201), "too-long"],
    ] as const) {
      await refused(a, pollMessage(chatId, question, ["Yes", "No"]), why, what);
    }
    for (const [what, question, options] of [
      ["one option", "Pizza?", ["Yes"]],
      ["eleven options", "Pizza?", [...ten, "One more"]],
      ["a blank option", "Pizza?", ["Yes", "  "]],
      ["two the same", "Pizza?", ["Yes", " yes "]],
      ["an option too long", "Pizza?", ["a".repeat(81), "No"]],
    ] as const) {
      await refused(
        a,
        pollMessage(chatId, question, [...options]),
        "bad-request",
        what,
      );
    }
    expect((await everything()).messages).toEqual(before.messages);
  });

  it("Confirm a poll can't be edited", async () => {
    const { chatId, a, poll } = await polled();
    await refused(
      a,
      editTo(chatId, poll.id, "Another question"),
      "not-allowed",
    );
    expect(await shownIn(a, chatId, poll.id)).toMatchObject({
      text: poll.text,
      editedAt: null,
    });
  });

  it("Confirm a poll sent again because its answer was lost comes back with the votes cast meanwhile", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    tick();
    const command = pollMessage(chatId, "Pizza?", ["Yes", "No"]);
    expect(await a.ask(command)).toMatchObject({ type: "sent" });
    await done(b, vote(chatId, command.messageId, [0]));

    const again = await a.ask({ ...command, requestId: uuid() });

    expect(again).toMatchObject({
      type: "sent",
      message: {
        id: command.messageId,
        poll: {
          options: [
            { text: "Yes", votes: 1 },
            { text: "No", votes: 0 },
          ],
          voters: 1,
        },
      },
    });
  });
});

describe("Voting", () => {
  it("Confirm a vote counts at once on every screen in the chat, moves, comes back after a sleep and can be taken back", async () => {
    const { ben, cam, chatId, a, b, c, poll } = await polled();
    const outsider = person("Made Up Outsider");
    await newChat([outsider]);
    const stranger = await connect(outsider);
    const phone = await connect(ben);

    await done(b, vote(chatId, poll.id, [0]));
    await settled(a, b, c, phone, stranger);
    for (const tab of [a, b, c, phone]) {
      expect(tally(latest(tab, poll.id)), tab.who.name).toEqual({
        votes: [1, 0, 0],
        voters: 1,
        yours: tab.who.memberId === ben.memberId ? [0] : [],
      });
    }
    expect(allChanges(stranger)).toEqual([]);

    await done(c, vote(chatId, poll.id, [0]));
    await done(b, vote(chatId, poll.id, [2]));
    await settled(a);
    expect(tally(latest(a, poll.id))).toMatchObject({
      votes: [1, 0, 1],
      voters: 2,
    });
    expect(await voters(a, chatId, poll.id)).toEqual([ids(cam), [], ids(ben)]);

    await evictDurableObject(chapter());
    const later = await connect(ben);
    expect(tally(await shownIn(later, chatId, poll.id))).toEqual({
      votes: [1, 0, 1],
      voters: 2,
      yours: [2],
    });

    await done(b, vote(chatId, poll.id, []));
    await settled(a);
    expect(tally(latest(a, poll.id))).toMatchObject({
      votes: [1, 0, 0],
      voters: 1,
    });
    expect(await voters(a, chatId, poll.id)).toEqual([ids(cam), [], []]);
  });

  it("Confirm the newest choice counts once after quick taps and two tabs, and the same choice again changes and sends nothing", async () => {
    const { ben, chatId, a, b, poll } = await polled();
    const phone = await connect(ben);

    const quick = [[0], [1], [2]].map((options) =>
      vote(chatId, poll.id, options),
    );
    await Promise.all(quick.map((command) => done(b, command)));
    await done(phone, vote(chatId, poll.id, [1]));
    await settled(a, b, phone);
    for (const tab of [a, b, phone]) {
      expect(tally(latest(tab, poll.id)), tab.who.name).toMatchObject({
        votes: [0, 1, 0],
        voters: 1,
      });
    }

    const told = changesOf(a, poll.id).length;
    await done(b, vote(chatId, poll.id, [1]));
    await done(phone, vote(chatId, poll.id, [1]));
    await settled(a);
    expect(changesOf(a, poll.id)).toHaveLength(told);
    expect(await voters(a, chatId, poll.id)).toEqual([[], ids(ben), []]);
  });

  it("Confirm a poll that allows more than one counts each choice and each person once", async () => {
    const { ben, cam, chatId, a, b, c, poll } = await polled(true);

    await done(b, vote(chatId, poll.id, [0]));
    await done(b, vote(chatId, poll.id, [0, 2]));
    await done(c, vote(chatId, poll.id, [2]));

    expect(tally(await shownIn(a, chatId, poll.id))).toMatchObject({
      votes: [1, 0, 2],
      voters: 2,
    });
    expect(await voters(a, chatId, poll.id)).toEqual([
      ids(ben),
      [],
      ids(ben, cam),
    ]);
    await done(b, vote(chatId, poll.id, [2]));
    expect(tally(await shownIn(b, chatId, poll.id))).toEqual({
      votes: [0, 0, 2],
      voters: 2,
      yours: [2],
    });
  });

  it("Confirm two choices where one is allowed, an option that isn't there and a message that isn't a poll are refused", async () => {
    const { chatId, a, b, poll } = await polled();
    const words = await say(a, chatId, "Not a poll");

    await refused(b, vote(chatId, poll.id, [0, 1]), "bad-request");
    await refused(b, vote(chatId, poll.id, [3]), "bad-request");
    await refused(b, vote(chatId, words.id, [0]), "bad-request");
    await refused(a, ending(chatId, words.id), "bad-request");

    expect(tally(await shownIn(b, chatId, poll.id))).toEqual({
      votes: [0, 0, 0],
      voters: 0,
      yours: [],
    });
  });

  it("Confirm a vote makes nothing unread, moves no chat and notifies nobody by push or email", async () => {
    startClock();
    const APP = "https://hq.made-up.test";
    const calls: string[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input as RequestInfo, init);
      if (request.url !== `${APP}/api/messages/push`) return real(input, init);
      calls.push(await request.text());
      return Response.json({ gone: [] });
    });
    await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
    const [ana, ben] = four();
    const phone = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${uuid()}`,
      p256dh: "made-up-key",
      auth: "made-up-auth",
    };
    const chatId = await newChat(
      [ana, ben],
      {},
      { [ana.memberId]: { push: true, devices: [phone] } },
    );
    const newerChat = await newChat([ana, ben]);
    // The second chat sent their state again with no push, so it's said once
    // more, as a newer one.
    await putMember(ana, { version: 2, push: true, devices: [phone] });
    const a = await connect(ana);
    const b = await connect(ben);
    const poll = await ask(a, chatId, "Pizza?", ["Yes", "No"]);
    tick();
    await say(a, newerChat, "Said after the poll");

    await done(b, vote(chatId, poll.id, [0]));

    const rows = (await list(a)).chats;
    expect(rows.map((chat) => chat.chatId)).toEqual([newerChat, chatId]);
    expect(rows[1].you.unread).toBe(0);
    const unread = await signed("POST", callPath("unread"), {
      memberIds: [ana.memberId],
    });
    expect(await unread.json()).toEqual({ members: [] });
    tick(3 * HOUR + SECOND);
    for (let i = 0; i < 10; i += 1) {
      const due = await inObject((state) => state.storage.getAlarm());
      if (due === null || due > Date.now()) break;
      await runDurableObjectAlarm(chapter());
    }
    expect(calls).toEqual([]);
  });

  it("Confirm someone sees no vote from a person they blocked, in the counts or the names, and everyone else does", async () => {
    startClock();
    const [me, blocked, friend] = four();
    const chatId = await newChat(
      [me, blocked, friend],
      {},
      { [me.memberId]: { blocked: [blocked.memberId] } },
    );
    const [mine, theirs, friends] = [
      await connect(me),
      await connect(blocked),
      await connect(friend),
    ];
    const poll = await ask(friends, chatId, "Pizza?", ["Yes", "No"]);

    await done(theirs, vote(chatId, poll.id, [0]));
    await done(friends, vote(chatId, poll.id, [1]));
    await settled(mine, friends);

    for (const change of changesOf(mine, poll.id)) {
      expect(change.poll!.options[0]!.votes).toBe(0);
    }
    expect(tally(await shownIn(mine, chatId, poll.id))).toMatchObject({
      votes: [0, 1],
      voters: 1,
    });
    expect(await voters(mine, chatId, poll.id)).toEqual([[], ids(friend)]);
    expect(tally(latest(friends, poll.id))).toMatchObject({
      votes: [1, 1],
      voters: 2,
    });
    expect(await voters(friends, chatId, poll.id)).toEqual([
      ids(blocked),
      ids(friend),
    ]);
  });

  it("Confirm someone out of the chat sees the poll as it was when they went", async () => {
    const { ana, ben, cam, chatId, a, b, c, poll } = await polled();
    await done(b, vote(chatId, poll.id, [0]));
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(cam, {
            inChat: false,
            leftHow: "left",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
        ],
        { version: 2 },
      ),
    );
    tick();
    await done(a, vote(chatId, poll.id, [1]));
    tick();
    await done(a, ending(chatId, poll.id));

    const seen = await shownIn(c, chatId, poll.id);

    expect(tally(seen)).toEqual({ votes: [1, 0, 0], voters: 1, yours: [] });
    expect(seen.poll!.endedAt).toBeNull();
  });
});

describe("Ending a poll", () => {
  it("Confirm only its maker ends a poll, nobody can vote on it after, and Undo opens it again for 5 minutes", async () => {
    const { ben, chatId, a, b, c, poll } = await polled();
    await done(b, vote(chatId, poll.id, [0]));

    await refused(b, ending(chatId, poll.id), "not-allowed");
    tick();
    const endedAt = Date.now();
    await done(a, ending(chatId, poll.id));
    await settled(b);
    expect(latest(b, poll.id).poll!.endedAt).toBe(endedAt);
    for (const options of [[1], [], [0]]) {
      await refused(b, vote(chatId, poll.id, options), "poll-ended");
    }
    await refused(c, vote(chatId, poll.id, [0]), "poll-ended");
    await refused(b, ending(chatId, poll.id, false), "not-allowed");
    expect(await voters(c, chatId, poll.id)).toEqual([ids(ben), [], []]);

    tick(4 * MINUTE);
    await done(a, ending(chatId, poll.id, false));
    await settled(b);
    expect(latest(b, poll.id).poll!.endedAt).toBeNull();
    await done(c, vote(chatId, poll.id, [1]));

    await done(a, ending(chatId, poll.id));
    tick(5 * MINUTE + SECOND);
    await refused(a, ending(chatId, poll.id, false), "poll-ended");
    const shown = await shownIn(a, chatId, poll.id);
    expect(shown.poll!.endedAt).not.toBeNull();
    expect(tally(shown)).toMatchObject({ votes: [1, 1, 0] });
  });

  for (const { what, why, bar } of barred("write")) {
    it(`Confirm the maker ${what} can't end their poll`, async () => {
      startClock();
      const [me, ben] = four();
      const chatId = await newChat([me, ben]);
      const mine = await connect(me);
      const b = await connect(ben);
      const poll = await ask(mine, chatId, "Pizza?", ["Yes", "No"]);
      await bar(chatId, me, [ben]);

      await refused(mine, ending(chatId, poll.id), why, what);

      expect((await shownIn(b, chatId, poll.id)).poll!.endedAt).toBeNull();
    });
  }
});

describe("Who may vote and ask who voted", () => {
  for (const { what, why, bar } of barred("react")) {
    it(`Confirm someone ${what} can't vote, take a vote back or ask who voted`, async () => {
      startClock();
      const [me, ben] = four();
      const chatId = await newChat([me, ben]);
      const mine = await connect(me);
      const b = await connect(ben);
      const poll = await ask(b, chatId, "Pizza?", ["Yes", "No"]);
      await done(mine, vote(chatId, poll.id, [0]));
      await bar(chatId, me, [ben]);

      for (const options of [[1], []]) {
        await refused(mine, vote(chatId, poll.id, options), why, what);
      }
      await refused(mine, whoVoted(chatId, poll.id), why, what);

      // Where nobody may react, nobody may ask who voted either, so what the
      // chat shows says whether the vote stayed.
      if (why === "read-only" || why === "cant-get-messages") {
        expect(tally(await shownIn(b, chatId, poll.id))).toEqual({
          votes: [1, 0],
          voters: 1,
          yours: [],
        });
      } else {
        expect(await voters(b, chatId, poll.id)).toEqual([ids(me), []]);
      }
    });
  }

  it("Confirm a poll from before someone was added, or one deleted, is gone to them, and an outsider finds no chat", async () => {
    startClock();
    const [ana, late, outsider] = four();
    const chatId = await newChat([ana]);
    const a = await connect(ana);
    const old = await ask(a, chatId, "Before them?", ["Yes", "No"]);
    tick();
    await putMember(late);
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 2 },
      ),
    );
    const deleted = await ask(a, chatId, "Deleted?", ["Yes", "No"]);
    await done(a, deletion(chatId, deleted.id));
    const lateTab = await connect(late);
    await putMember(outsider);
    const stranger = await connect(outsider);

    for (const [what, id] of [
      ["from before they were added", old.id],
      ["deleted", deleted.id],
    ]) {
      await refused(lateTab, vote(chatId, id, [0]), "gone", what);
      await refused(lateTab, whoVoted(chatId, id), "gone", what);
    }
    await refused(a, ending(chatId, deleted.id), "gone");
    await refused(stranger, vote(chatId, old.id, [0]), "not-found");
    await refused(stranger, whoVoted(chatId, old.id), "not-found");
    expect((await shownIn(a, chatId, deleted.id)).poll).toBeNull();
    expect(await voters(a, chatId, old.id)).toEqual([[], []]);
  });
});

describe("What becomes of a poll's votes", () => {
  async function alarms(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      tick(MINUTE);
      await runDurableObjectAlarm(chapter());
    }
  }

  async function eraseMember(who: Person): Promise<void> {
    for (let calls = 0; calls < 50; calls += 1) {
      const response = await signed(
        "DELETE",
        callPath("delete-member", who.memberId),
        undefined,
      );
      expect(response.status).toBe(200);
      if (((await response.json()) as { done: boolean }).done) return;
    }
    throw new Error("Erasing a member never answered done");
  }

  const report = async (chatId: string, messageId: string, by: Person) => {
    const response = await signed("POST", callPath("report", chatId), {
      reportId: uuid(),
      messageId,
      reporterId: by.memberId,
    });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return text;
  };

  it("Confirm a report's copy has the question and options and never who voted", async () => {
    const { ben, cam, chatId, b, c, poll } = await polled();
    await done(b, vote(chatId, poll.id, [0]));
    await done(c, vote(chatId, poll.id, [1]));

    const text = await report(chatId, poll.id, ben);

    const copy = JSON.parse(text) as { messages: unknown[] };
    expect(copy.messages).toEqual([
      expect.objectContaining({ text: poll.text, poll: { options: FOOD } }),
    ]);
    expect(text).not.toContain(cam.memberId);
    expect(text).not.toContain(ben.memberId);
  });

  it("Confirm a deleted poll's votes are erased with its words after 14 days", async () => {
    const { ben, chatId, a, b, poll } = await polled();
    await done(b, vote(chatId, poll.id, [0]));
    expect(await kept(poll.id)).toHaveLength(1);
    await done(a, deletion(chatId, poll.id));

    tick(15 * DAY);
    await alarms();

    expect(await kept(poll.id)).toEqual([]);
    expect(await savedWith("Tacos")).toBe(0);
    expect(await report(chatId, poll.id, ben)).not.toContain("Tacos");
  });

  it("Confirm a poll past 12 months goes with its votes", async () => {
    const { chatId, b, poll } = await polled();
    await done(b, vote(chatId, poll.id, [0]));
    expect(await kept(poll.id)).toHaveLength(1);

    tick(367 * DAY);
    await alarms();

    expect(await savedWith(poll.text)).toBe(0);
    expect(await kept(poll.id)).toEqual([]);
  });

  it("Confirm a voter's deleted account takes their votes and the counts change on open screens, and the maker's takes the poll and every vote", async () => {
    const { ana, ben, cam, chatId, a, b, c, poll } = await polled();
    await done(b, vote(chatId, poll.id, [0]));
    await done(c, vote(chatId, poll.id, [0]));
    await openChat(a, chatId);
    expect(await kept(poll.id)).toHaveLength(2);

    await eraseMember(ben);

    const changed = await a.next("changed", (e) =>
      e.messages.some((m) => m.id === poll.id && m.poll?.voters === 1),
    );
    expect(
      tally(changed.messages.find((m) => m.id === poll.id)!),
    ).toMatchObject({ votes: [1, 0, 0], voters: 1 });
    expect(await voters(a, chatId, poll.id)).toEqual([ids(cam), [], []]);
    expect(JSON.stringify(await kept(poll.id))).not.toContain(ben.memberId);

    await eraseMember(ana);

    expect(await kept(poll.id)).toEqual([]);
    expect(await savedWith(poll.text)).toBe(0);
  });
});
