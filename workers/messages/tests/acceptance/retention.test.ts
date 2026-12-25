// What the service erases: messages over 12 months old, everything a deleted
// account wrote, and a deleted chat. The clock is moved by hand and the alarm
// run when a test wants it, and what's left is read from every table there is.
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  readAnswer,
  type Line,
} from "../../../../lib/messages/contract.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  closeTabs,
  connect,
  everything,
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
  closedWith,
  end,
  endAccess,
  expectRefused,
  HOUR,
  list,
  messageIds,
  MINUTE,
  newChat,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "./helpers.ts";
import { by, done, editTo, reactWith, shownIn } from "./changing.ts";
import { ask, vote } from "./polling.ts";
import { fakeWeb, readLink } from "./linking.ts";
import { due, file, keys, photo, share, upload } from "./uploading.ts";

beforeEach(begin);
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const DAY = 24 * HOUR;

const ONE_DOT_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

// ---- The alarm ----

async function alarmRuns(): Promise<void> {
  expect(
    await runDurableObjectAlarm(chapter()),
    "the service's daily timer is set",
  ).toBe(true);
}

/** Runs the alarm a few times, moments apart, so what it starts can finish. */
async function alarms(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    tick(MINUTE);
    await alarmRuns();
  }
}

/** A day at a time until something is true. */
async function nightsUntil(
  holds: () => Promise<boolean>,
  what: string,
  most = 100,
): Promise<void> {
  for (let i = 0; i < most; i += 1) {
    if (await holds()) return;
    tick(DAY);
    await alarmRuns();
  }
  expect(await holds(), what).toBe(true);
}

// ---- HQ's calls to erase ----

/** A call with no body, signed as HQ signs one. */
const erase = (path: string) => signed("DELETE", path, undefined);

async function eraseMemberOnce(who: Person): Promise<boolean> {
  const response = await erase(callPath("delete-member", who.memberId));
  const text = await response.text();
  expect(response.status, `erasing a member: ${text}`).toBe(200);
  const answer = readAnswer("delete-member", text);
  expect(answer.ok, text).toBe(true);
  return answer.ok && answer.value.done;
}

/** Calls until it's done, as HQ does, and answers with how many calls it took. */
async function eraseMember(who: Person): Promise<number> {
  for (let calls = 1; calls <= 500; calls += 1) {
    if (await eraseMemberOnce(who)) return calls;
  }
  throw new Error("Erasing a member never answered done");
}

async function eraseChat(chatId: string): Promise<void> {
  const response = await erase(callPath("delete-chat", chatId));
  const text = await response.text();
  expect(response.status, `erasing a chat: ${text}`).toBe(200);
  expect(readAnswer("delete-chat", text).ok, text).toBe(true);
}

// ---- What's held ----

/**
 * Everything held, but for the marks of deleted chats, which keep a chat's id
 * so that nothing can bring it back.
 */
const whole = async () => {
  const { erased_chats: _marks, ...rest } = await everything();
  return JSON.stringify(rest);
};

/**
 * Every row that says something about a member. Their bare id may stay in other
 * people's gray lines, in who others blocked and in who started a chat, and in
 * the mark that they were erased.
 */
async function rowsAbout(who: Person): Promise<string[]> {
  const found: string[] = [];
  for (const [table, rows] of Object.entries(await everything())) {
    if (table === "erased_members") continue;
    for (const row of rows as Record<string, unknown>[]) {
      const rest = { ...row };
      if (table === "messages") delete rest.line;
      if (table === "chats") delete rest.started_by;
      if (table === "members" && rest.id !== who.memberId) delete rest.blocked;
      const text = JSON.stringify(rest);
      if (text.includes(who.memberId) || text.includes(who.name))
        found.push(`${table}: ${text}`);
    }
  }
  return found;
}

/** Everything kept of one chat, to say that nothing about it changed. */
async function keptOf(chatId: string) {
  const all = (await everything()) as Record<string, Record<string, unknown>[]>;
  return {
    chat: all.chats.filter((row) => row.id === chatId),
    seats: all.seats.filter((row) => row.chat_id === chatId),
    messages: all.messages.filter((row) => row.chat_id === chatId),
  };
}

/**
 * Puts a great many messages in a chat, straight into the table: far quicker
 * than sending them one by one.
 */
function manyMessages(
  chatId: string,
  from: Person,
  count: number,
  words: string,
): Promise<void> {
  const prefix = `${uuid()}-`;
  const sentAt = Date.now();
  return inObject((state) => {
    const { sql } = state.storage;
    const { n } = sql
      .exec<{ n: number }>(
        "SELECT COALESCE(MAX(n), 0) AS n FROM messages WHERE chat_id = ?",
        chatId,
      )
      .one();
    sql.exec(
      `WITH RECURSIVE one(i) AS (
         SELECT 1 UNION ALL SELECT i + 1 FROM one WHERE i < ?
       )
       INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at)
       SELECT ?, ? + i, ? || i, 'message', ?, ?, ? FROM one`,
      count,
      chatId,
      n,
      prefix,
      from.memberId,
      words,
      sentAt,
    );
  });
}

const listed = async (tab: Tab, chatId: string) =>
  (await list(tab)).chats.find((chat) => chat.chatId === chatId);

// ---- 12 months ----

describe("A message 12 months old", () => {
  it("Confirm a message over 12 months old is gone after the alarm, with nobody connected, and the list is right afterwards", async () => {
    startClock();
    const writer = person("Made Up Writer");
    const reader = person("Made Up Reader");
    const mixed = await newChat([writer, reader], { name: "Made Up Mixed" });
    const quiet = await newChat([writer, reader], { name: "Made Up Quiet" });
    const tab = await connect(writer);
    const old = [
      await say(tab, mixed, "First of the old words"),
      await say(tab, mixed, "Second of the old words"),
    ];
    const onlyOld = await say(tab, quiet, "Third of the old words");
    // Three days later, so it's 364 days old when the others are 367.
    clock(3 * DAY);
    const newer = await say(
      await connect(writer),
      mixed,
      "Words that are newer",
    );
    closeTabs();

    clock(367 * DAY);
    await alarms();

    const held = await whole();
    for (const { text, id } of [...old, onlyOld]) {
      expect(held, text).not.toContain(text);
      expect(held, text).not.toContain(id);
    }
    expect(await savedWith(newer.text)).toBe(1);

    const mine = await connect(reader);
    const chats = (await list(mine)).chats;
    const first = chats.find((chat) => chat.chatId === mixed)!;
    expect(first.last).toMatchObject({ id: newer.id, text: newer.text });
    expect(first.you.unread).toBe(1);
    const second = chats.find((chat) => chat.chatId === quiet);
    expect(second, "a chat whose messages have all gone").toBeDefined();
    expect(second!.you.unread).toBe(0);
    expect(second!.last?.kind).not.toBe("message");
    expect(messageIds((await openChat(mine, mixed)).items)).toEqual([newer.id]);
    expect(messageIds((await openChat(mine, quiet)).items)).toEqual([]);

    const again = await connect(writer);
    const after = await say(again, quiet, "Words after the clean-up");
    expect(after.n, "a number never used before").toBeGreaterThan(onlyOld.n);
    expect((await say(again, mixed, "And here too")).n).toBeGreaterThan(
      newer.n,
    );
  });

  it("Confirm an old message's reactions, earlier wording and votes go with it after the alarm, and a newer message keeps its own", async () => {
    startClock();
    const writer = person("Made Up Writer");
    const reader = person("Made Up Reader");
    const chatId = await newChat([writer, reader], { name: "Made Up Mixed" });
    const tab = await connect(writer);
    const theirs = await connect(reader);
    const old = await say(tab, chatId, "Old words, first wording");
    const oldPoll = await ask(tab, chatId, "An old question?", ["Yes", "No"]);
    await done(tab, editTo(chatId, old.id, "Old words, second wording"));
    await done(theirs, reactWith(chatId, old.id, "👍"));
    await done(theirs, vote(chatId, oldPoll.id, [0]));
    closeTabs();

    // Three days later, so it's 364 days old when the others are 367.
    clock(3 * DAY);
    const newer = await connect(writer);
    const fresh = await say(newer, chatId, "Newer words, first wording");
    await done(newer, editTo(chatId, fresh.id, "Newer words, second wording"));
    await done(await connect(reader), reactWith(chatId, fresh.id, "😂"));
    const freshPoll = await ask(newer, chatId, "A newer question?", [
      "Yes",
      "No",
    ]);
    await done(await connect(reader), vote(chatId, freshPoll.id, [1]));
    closeTabs();

    const before = await everything();
    expect(before.reactions, "both reactions are held").toHaveLength(2);
    expect(before.earlier_wording, "both earlier wordings").toHaveLength(2);
    expect(before.votes, "both votes are held").toHaveLength(2);

    clock(367 * DAY);
    await alarms();

    const tables = await everything();
    const gone = JSON.stringify([
      tables.reactions,
      tables.earlier_wording,
      tables.votes,
    ]);
    expect(gone).not.toContain(old.id);
    expect(gone).not.toContain(oldPoll.id);
    expect(gone).not.toContain(old.text);
    expect(tables.reactions).toHaveLength(1);
    expect(tables.earlier_wording).toHaveLength(1);
    expect(tables.votes, "only the newer poll's vote stays").toHaveLength(1);
    expect(JSON.stringify(tables.votes)).toContain(freshPoll.id);
    expect(JSON.stringify(tables.reactions)).toContain(fresh.id);
    expect(JSON.stringify(tables.earlier_wording)).toContain(fresh.text);
    expect(
      await shownIn(await connect(reader), chatId, fresh.id),
    ).toMatchObject({
      text: "Newer words, second wording",
      reactions: [by("😂", reader)],
    });
  });

  it("Confirm a few hundred old messages are all gone after the alarm has run over several days, and newer ones stay", async () => {
    startClock();
    const writers = [1, 2, 3, 4].map((i) => person(`Made Up Writer ${i}`));
    const chatId = await newChat(writers);
    const tabs: Tab[] = [];
    for (const one of writers) tabs.push(await connect(one));
    for (let i = 0; i < 300; i += 1) {
      tick(2_000);
      await say(tabs[i % 4], chatId, `An old message ${i}`);
    }
    closeTabs();
    clock(60 * DAY);
    const newer = await say(
      await connect(writers[0]),
      chatId,
      "A newer message",
    );
    closeTabs();

    clock(367 * DAY);
    await nightsUntil(
      async () => (await savedWith("An old message")) === 0,
      "every old message is gone",
      30,
    );

    expect(await savedWith(newer.text)).toBe(1);
    const mine = await connect(writers[1]);
    expect(messageIds((await openChat(mine, chatId)).items)).toEqual([
      newer.id,
    ]);
  }, 60_000);
});

// ---- A deleted account ----

describe("A deleted account", () => {
  it("Confirm erasing a deleted account takes every message they sent out of every chat they're in or were in, and leaves other people's", async () => {
    startClock();
    const pat = person("Made Up Quentin Vanishing");
    const ana = person("Made Up Ana");
    const ben = person("Made Up Ben");
    const cal = person("Made Up Cal");

    const group = await newChat([pat, ana, ben]);
    const leftByPat = await newChat([pat, ana], { name: "Made Up Left" });
    const leftByCal = await newChat([pat, cal, ana], { name: "Made Up Gone" });
    const direct = await newChat([pat, ana], { kind: "direct", name: null });
    const onlyPat = await newChat([pat, ben], { kind: "direct", name: null });

    const pats = await connect(pat);
    const anas = await connect(ana);
    const bens = await connect(ben);
    const theirs = [
      await say(pats, group, "Vanishing words in the group"),
      await say(pats, leftByPat, "Vanishing words before leaving"),
      await say(pats, leftByCal, "Vanishing words Cal saw"),
      await say(pats, direct, "Vanishing words to Ana"),
      await say(pats, onlyPat, "Vanishing words to Ben"),
    ];
    const others = [
      await say(anas, group, "Ana stays in the group"),
      await say(bens, group, "Ben stays in the group"),
      await say(anas, leftByPat, "Ana stays where Pat left"),
      await say(anas, direct, "Ana stays with Pat"),
      // Something Cal can still read, so the chat stays on their list.
      await say(anas, leftByCal, "Ana stays where Cal was"),
    ];

    tick();
    const wentAt = Date.now();
    const gone = (how: "left" | "removed") => ({
      inChat: false,
      leftHow: how,
      periods: [{ from: 1_000, until: wentAt }],
    });
    await putChat(
      leftByPat,
      chatOf([seat(pat, gone("left")), seat(ana)], {
        version: 2,
        name: "Made Up Left",
      }),
    );
    await putChat(
      leftByCal,
      chatOf([seat(pat), seat(cal, gone("removed")), seat(ana)], {
        version: 2,
        name: "Made Up Gone",
      }),
    );
    const cals = await connect(cal);
    const before = await listed(cals, leftByCal);
    expect(
      before?.first.map((one) => one.name),
      "Cal's copy of the chat names Pat",
    ).toContain(pat.name);

    await eraseMember(pat);

    await closedWith(pats, "the erased member's connection");
    const held = await whole();
    expect(held).not.toContain(pat.name);
    for (const { text, id } of theirs) {
      expect(held, text).not.toContain(text);
      expect(held, text).not.toContain(id);
    }
    for (const { text } of others) expect(await savedWith(text), text).toBe(1);
    expect(await rowsAbout(pat)).toEqual([]);

    const anaAgain = await connect(ana);
    const one = await listed(anaAgain, direct);
    expect(one, "the other person keeps the one-to-one").toBeDefined();
    expect(JSON.stringify(one!.first)).not.toContain(pat.name);
    const opened = await openChat(anaAgain, direct);
    expect(messageIds(opened.items)).toEqual([others[3].id]);
    const inGroup = await openChat(anaAgain, group);
    expect(messageIds(inGroup.items)).toEqual([others[0].id, others[1].id]);
    expect(inGroup.people.map((p) => p.memberId)).not.toContain(pat.memberId);
    const benAgain = await connect(ben);
    expect(
      await listed(benAgain, onlyPat),
      "a one-to-one only they wrote in",
    ).toBeDefined();
    const after = await listed(await connect(cal), leftByCal);
    expect(after, "Cal keeps the chat they were removed from").toBeDefined();
    expect(JSON.stringify(after!.first)).not.toContain(pat.name);
  });

  it("Confirm erasing an account with a great many messages takes more than one call, finishes, and can be repeated", async () => {
    startClock();
    const pat = person("Made Up Prolific");
    const ana = person("Made Up Ana");
    const chats = [await newChat([pat, ana]), await newChat([pat, ana])];
    for (const chatId of chats) {
      await manyMessages(chatId, pat, 2_500, "Prolific words");
    }
    const kept = await say(await connect(ana), chats[0], "Ana stays");

    expect(await eraseMemberOnce(pat), "more is left after one call").toBe(
      false,
    );
    await eraseMember(pat);

    expect(await savedWith("Prolific words")).toBe(0);
    expect(await savedWith(kept.text)).toBe(1);
    expect(await eraseMemberOnce(pat), "called again once done").toBe(true);
    expect(await savedWith(kept.text)).toBe(1);
  }, 60_000);

  it("Confirm a late or repeated state from HQ leaves nothing about an erased account", async () => {
    startClock();
    const pat = person("Made Up Quentin Vanishing");
    const ana = person("Made Up Ana");
    const chatId = await newChat([pat, ana]);
    await say(await connect(pat), chatId, "Words that go");
    await eraseMember(pat);

    // Their own state, late: the one from before, and one newer than any.
    await putMember(pat);
    await putMember(pat, { version: 99 });
    const listing = (over: Parameters<typeof seat>[1], version: number) =>
      putChat(
        chatId,
        chatOf([seat(pat, over), seat(ana)], {
          version,
          name: `Made Up Group ${version}`,
        }),
      );
    await listing({ name: "Former member", gone: "account-deleted" }, 5);
    expect(await rowsAbout(pat)).toEqual([]);
    await listing({ gone: null }, 6);
    expect(await rowsAbout(pat)).toEqual([]);

    await expectRefused(await tokenFor(pat), "an erased member's token");
    expect(
      (await listed(await connect(ana), chatId))?.name,
      "the rest of the state is still taken",
    ).toBe("Made Up Group 6");
  });

  it("Confirm the mark of an erased account is only its id and time, kept 59 days later and gone after 61", async () => {
    startClock();
    const pat = person("Made Up Quentin Vanishing");
    const ana = person("Made Up Ana");
    const chatId = await newChat([pat, ana]);
    await say(await connect(pat), chatId, "Words that go");
    closeTabs();

    const before = Date.now();
    await eraseMember(pat);
    const mark = (await everything()).erased_members;
    expect(mark).toEqual([{ member_id: pat.memberId, at: expect.any(Number) }]);
    const { at } = mark[0] as { at: number };
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());

    clock(59 * DAY);
    await alarms();
    expect((await everything()).erased_members).toEqual(mark);

    clock(62 * DAY);
    await alarms();
    expect((await everything()).erased_members).toEqual([]);
  });
});

// ---- A deleted chat ----

describe("A deleted chat", () => {
  it("Confirm a deleted chat can't be listed, opened or written in at once, loses every row, and other chats are untouched", async () => {
    startClock();
    const ana = person("Made Up Ana");
    const ben = person("Made Up Ben");
    const doomed = await newChat([ana, ben], { name: "Made Up Doomed" });
    const other = await newChat([ana, ben], { name: "Made Up Kept" });
    const anas = await connect(ana);
    const said = await say(anas, doomed, "Doomed words");
    await say(anas, other, "Words that are kept");
    // Big enough to be erased a portion at a time.
    await manyMessages(doomed, ben, 5_000, "Doomed bulk");
    const untouched = await keptOf(other);

    await eraseChat(doomed);

    const bens = await connect(ben);
    expect((await list(bens)).chats.map((chat) => chat.chatId)).toEqual([
      other,
    ]);
    expect(
      await bens.ask({ type: "open", requestId: uuid(), chatId: doomed }),
    ).toMatchObject({ type: "refused", why: "not-found" });
    expect(await bens.ask(sendCommand(doomed, "Still here?"))).toMatchObject({
      type: "refused",
      why: "not-found",
    });
    closeTabs();

    await nightsUntil(
      async () => !(await whole()).includes(doomed),
      "no row about the deleted chat is left",
    );

    const held = await whole();
    expect(held).not.toContain("Doomed");
    expect(held).not.toContain(said.id);
    expect(await keptOf(other)).toEqual(untouched);

    await eraseChat(doomed);
    await eraseChat(uuid());
    expect(await keptOf(other)).toEqual(untouched);
  }, 60_000);

  it("Confirm the mark of a deleted chat is only its id and time, kept 59 days later and gone after 61", async () => {
    startClock();
    const ana = person("Made Up Ana");
    const ben = person("Made Up Ben");
    const chatId = await newChat([ana, ben]);
    await say(await connect(ana), chatId, "Words that go");
    closeTabs();

    const before = Date.now();
    await eraseChat(chatId);
    const mark = (await everything()).erased_chats;
    expect(mark).toEqual([{ chat_id: chatId, at: expect.any(Number) }]);
    const { at } = mark[0] as { at: number };
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());

    clock(59 * DAY);
    await alarms();
    expect((await everything()).erased_chats).toEqual(mark);

    clock(62 * DAY);
    await alarms();
    expect((await everything()).erased_chats).toEqual([]);
  });
});

// ---- Every table ----

describe("Every table", () => {
  it("Confirm no row about an erased account or a deleted chat is left in any table, with every table filled first", async () => {
    startClock();
    // Someone and a chat erased before the rest, so each table of marks has a
    // row in it.
    const earlier = person("Made Up Earlier");
    await putMember(earlier);
    await eraseMember(earlier);
    await eraseChat(await newChat([person("Made Up Early Bird")]));

    const pat = person("Made Up Quentin Vanishing");
    const ana = person("Made Up Ana");
    const ben = person("Made Up Ben");
    await putSettings({ version: 1, appName: "Made Up App" });
    const group = await newChat(
      [pat, ana, ben],
      { startedBy: pat.memberId },
      { [ana.memberId]: { blocked: [pat.memberId] } },
    );
    const direct = await newChat([pat, ana], { kind: "direct", name: null });
    const left = await newChat([pat, ben], { name: "Made Up Left" });
    const doomed = await newChat([pat, ana], { name: "Made Up Doomed" });

    const pats = await connect(pat);
    const anas = await connect(ana);
    const patsInGroup = await say(pats, group, "Vanishing words in the group");
    await say(pats, direct, "Vanishing words to Ana");
    await say(pats, left, "Vanishing words before leaving");
    await say(anas, direct, "Ana stays with Pat");
    const anasDoomed = await say(anas, doomed, "Doomed words from Ana");
    const patsDoomed = await say(pats, doomed, "Doomed words from Pat");
    const anasInGroup = await say(anas, group, "Ana's first wording");

    // Edits and reactions to erase with their writer, with the message they're
    // on and with their chat, beside some of Ana's that stay.
    await done(
      pats,
      editTo(group, patsInGroup.id, "Vanishing words, edited in the group"),
    );
    await done(anas, editTo(group, anasInGroup.id, "Ana's second wording"));
    await done(pats, reactWith(group, anasInGroup.id, "👍"));
    await done(anas, reactWith(group, anasInGroup.id, "👍"));
    await done(anas, reactWith(group, patsInGroup.id, "😂"));
    await done(anas, editTo(doomed, anasDoomed.id, "Doomed words, edited"));
    await done(anas, reactWith(doomed, patsDoomed.id, "😮"));
    await done(pats, reactWith(doomed, anasDoomed.id, "😢"));

    // Votes: theirs in someone else's poll, someone's in theirs, and both of
    // those in the chat that's deleted.
    const options = ["Yes", "No"];
    const patsPoll = await ask(pats, group, "Vanishing words asked?", options);
    const anasPoll = await ask(anas, group, "Ana asks the group?", options);
    const doomedPoll = await ask(anas, doomed, "Doomed poll?", options);
    await done(anas, vote(group, patsPoll.id, [0]));
    await done(pats, vote(group, anasPoll.id, [1]));
    await done(pats, vote(doomed, doomedPoll.id, [0]));

    // Changed, reacted to and removed for a report, by the one who's erased
    // and in the chat that's deleted.
    const patsOwn = await say(pats, group, "Vanishing words to change");
    const doomedOwn = await say(anas, doomed, "Doomed words to change");
    tick();
    await done(pats, editTo(group, patsOwn.id, "Vanishing words, changed"));
    await done(anas, editTo(doomed, doomedOwn.id, "Doomed words, changed"));
    await done(pats, reactWith(group, patsOwn.id, "👍"));
    await done(anas, reactWith(doomed, doomedOwn.id, "👍"));
    for (const [chatId, text] of [
      [group, "Vanishing words to remove"],
      [doomed, "Doomed words to remove"],
    ] as const) {
      const { id } = await say(pats, chatId, text);
      const answer = await signed("POST", callPath("remove-reported", chatId), {
        reportId: uuid(),
        messageId: id,
      });
      expect(await answer.json()).toEqual({ removed: true });
    }

    // Files: one of theirs in a report's copy, one in the chat that's deleted,
    // one of Ana's that stays, one asked for and never sent, and the deleted
    // chat's own photo.
    const reported = file();
    const staying = file();
    const reportedIn = await share(pats, group, [reported]);
    await share(pats, doomed, [photo()]);
    await share(anas, direct, [staying]);
    await upload(pats, group, [file()]);
    const chatPhoto = photo();
    await upload(pats, doomed, [chatPhoto], { chatPhoto: true });
    await putChat(
      doomed,
      chatOf([seat(pat), seat(ana)], {
        version: 2,
        name: "Made Up Doomed",
        photo: chatPhoto.id,
      }),
    );
    const reportId = uuid();
    const report = await signed("POST", callPath("report", group), {
      reportId,
      messageId: reportedIn,
      reporterId: ben.memberId,
    });
    expect(report.status).toBe(200);

    tick();
    const line: Line = {
      key: "made-up-line",
      what: "added",
      at: Date.now(),
      byMemberId: pat.memberId,
      memberIds: [ben.memberId],
    };
    await putChat(
      group,
      chatOf([seat(pat), seat(ana), seat(ben)], {
        version: 2,
        startedBy: pat.memberId,
      }),
      [line],
    );
    await putChat(
      left,
      chatOf(
        [
          seat(pat, {
            inChat: false,
            leftHow: "left",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
          seat(ben),
        ],
        { version: 2, name: "Made Up Left" },
      ),
    );
    // A page they read and never sent a message with. It waits only 10 minutes,
    // so it's read here, where the clock moves no further before they're erased.
    const web = fakeWeb();
    const picture = web.at(
      "https://images.example.org/unsent",
      () =>
        new Response(ONE_DOT_PNG, { headers: { "content-type": "image/png" } }),
    );
    const unsent = web.titled(
      "https://news.example.org/vanishing-unsent",
      "Vanishing words on a page",
      `<meta property="og:image" content="${picture}">`,
    );
    const stored = await keys();
    await readLink(pats, unsent);
    const unsentPictures = (await keys()).filter(
      (key) => !stored.includes(key),
    );
    expect(unsentPictures, "the unsent page's picture is stored").toHaveLength(
      1,
    );
    vi.restoreAllMocks();

    await endAccess([pat], Date.now());

    // A chat closed for a restore has a row of its own until it opens or goes.
    const restoreCall = async (
      name: "restore-start" | "restore-rows",
      sent: object,
    ) => {
      const path = callPath(name, doomed);
      const body = JSON.stringify(sent);
      return request(
        "POST",
        path,
        body,
        await signCall(
          SECRETS,
          { method: "POST", path, body },
          Date.now(),
          "restore",
        ),
      );
    };
    const run = uuid();
    const started = await restoreCall("restore-start", {
      run,
      restoredTo: Date.now(),
      newest: 100,
    });
    expect(await started.json()).toEqual({ closed: true });

    // Restores count what they write, so one message that's missing is put back.
    const like = await inObject((state) =>
      state.storage.sql
        .exec<Record<string, string | number | null>>(
          "SELECT * FROM messages WHERE id = ?",
          anasDoomed.id,
        )
        .one(),
    );
    const lost = {
      ...like,
      id: uuid(),
      n: 100,
      sent_at: Date.now(),
      text: "Doomed words put back",
      edited_at: null,
    };
    const put = await restoreCall("restore-rows", {
      run,
      table: "messages",
      columns: Object.keys(lost),
      rows: [Object.values(lost)],
    });
    expect(await put.json()).toEqual({ added: 1, repaired: 0 });

    // A key is held only while the bucket is being cleared, so it's put there
    // by hand, with something under it.
    const leftover = `c/${doomed}/${uuid()}`;
    await env.FILES.put(leftover, "made up");
    await inObject((state) => {
      state.storage.sql.exec("INSERT INTO erasing (key) VALUES (?)", leftover);
    });

    // A table added later is empty here until this test fills it.
    for (const [table, rows] of Object.entries(await everything())) {
      expect(rows.length, `the table "${table}" is filled`).toBeGreaterThan(0);
    }

    await eraseMember(pat);
    // Looked at before days go by, which would drop an unsent page anyway.
    expect((await everything()).read_links).toEqual([]);
    await due();
    expect(await keys()).not.toContain(unsentPictures[0]);
    await eraseChat(doomed);
    await nightsUntil(
      async () => !(await whole()).includes(doomed),
      "no row about the deleted chat is left",
    );
    await due();
    // Nothing of theirs or of the deleted chat is stored, but for the report's
    // own copy.
    expect(await keys()).toEqual(
      [`c/${direct}/${staying.id}`, `r/${reportId}/${reported.id}`].sort(),
    );

    expect(await rowsAbout(pat)).toEqual([]);
    // These rows name no member, so the line above can't see them.
    expect((await everything()).removed_for_reports).toEqual([]);
    expect((await everything()).restores).toEqual([]);
    const held = await whole();
    expect(held).not.toContain("Vanishing words");
    expect(held).not.toContain("Doomed");
    expect(await savedWith("Ana stays with Pat")).toBe(1);

    // Nothing hanging on a message that went is left behind.
    const tables = await everything();
    const changes = JSON.stringify([
      tables.earlier_wording,
      tables.reactions,
      tables.votes,
    ]);
    for (const message of [
      patsInGroup,
      patsDoomed,
      anasDoomed,
      patsPoll,
      doomedPoll,
    ]) {
      expect(changes, message.text).not.toContain(message.id);
    }
    // Ana's own earlier wording and reaction stay.
    expect(JSON.stringify(tables.earlier_wording)).toContain(anasInGroup.text);
    expect(
      await shownIn(await connect(ana), group, anasInGroup.id),
    ).toMatchObject({
      text: "Ana's second wording",
      reactions: [by("👍", ana)],
    });
  });
});

// ---- Only HQ may erase ----

describe("The calls that erase", () => {
  it("Confirm an unsigned or wrongly signed call to erase a member or a chat is refused and erases nothing", async () => {
    startClock();
    const pat = person("Made Up Quentin Vanishing");
    const ana = person("Made Up Ana");
    const chatId = await newChat([pat, ana]);
    await say(await connect(pat), chatId, "Words that are wanted");
    closeTabs();
    const before = await everything();

    const paths = [
      callPath("delete-member", pat.memberId),
      callPath("delete-chat", chatId),
    ];
    for (const path of paths) {
      const unsigned = await request("DELETE", path);
      expect(unsigned.status, `unsigned ${path}`).toBe(401);
      const wrong = await request(
        "DELETE",
        path,
        undefined,
        await signCall(
          { current: "another-made-up-secret-that-is-wrong" },
          { method: "DELETE", path },
          Date.now(),
        ),
      );
      expect(wrong.status, `another secret, ${path}`).toBe(401);
      const moved = await request(
        "DELETE",
        path,
        undefined,
        await signCall(
          { current: "made-up-secret-for-the-tests-only" },
          { method: "DELETE", path: callPath("delete-chat", uuid()) },
          Date.now(),
        ),
      );
      expect(moved.status, `signed for another path, ${path}`).toBe(401);
    }
    expect(await everything()).toEqual(before);

    // The same calls signed properly do erase, so the refusals mattered.
    await eraseMember(pat);
    expect(await savedWith("Words that are wanted")).toBe(0);
    await eraseChat(chatId);
    await nightsUntil(
      async () => !(await whole()).includes(chatId),
      "the chat is erased",
    );
  });
});
