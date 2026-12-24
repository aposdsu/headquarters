// Changing a message's words and deleting your own: who may and until when,
// who is told, what a chat looks like afterwards, and what's kept and for how
// long.
import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LIMITS, type Line } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  closeTabs,
  connect,
  everything,
  inObject,
  person,
  putMember,
  sendCommand,
  uuid,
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
  type Said,
} from "./helpers.ts";
import {
  allChanges,
  barred,
  by,
  changesOf,
  deletion,
  done,
  editTo,
  latest,
  reactionsOf,
  reactWith,
  refused,
  settled,
  shownIn,
} from "./changing.ts";

beforeEach(begin);
afterEach(end);

const DAY = 24 * HOUR;

const four = () =>
  [
    person("Made Up Ana"),
    person("Made Up Ben"),
    person("Made Up Cam"),
    person("Made Up Dee"),
  ] as const;

/** A deleted message as it's sent: no words and no reactions. */
const deletedView = (message: Said) => ({
  kind: "message",
  id: message.id,
  n: message.n,
  at: message.at,
  text: "",
  gone: "deleted",
  reactions: [],
});

/**
 * Expects this tab to have been told the message is deleted, with the chat as
 * it is now in the same event, and gives back that chat.
 */
function toldDeleted(tab: Tab, message: Said) {
  expect(latest(tab, message.id), tab.who.name).toMatchObject(
    deletedView(message),
  );
  const event = tab.events
    .flatMap((one) => (one.type === "changed" ? [one] : []))
    .find((one) =>
      one.messages.some((m) => m.id === message.id && m.gone === "deleted"),
    )!;
  expect(event.chat, `the chat, told to ${tab.who.name}`).toMatchObject({
    chatId: event.chatId,
  });
  return event.chat!;
}

/** How many changes each of these tabs has been sent, for each message. */
const told = (...tabs: Tab[]) => tabs.map((tab) => allChanges(tab).length);

describe("Editing", () => {
  it("Confirm editing your own message sends everyone who can read it the new words marked as edited", async () => {
    startClock();
    const [ana, ben, blocker, late] = four();
    const chatId = await newChat(
      [ana, ben, blocker],
      {},
      { [blocker.memberId]: { blocked: [ana.memberId] } },
    );
    const phone = await connect(ana);
    const laptop = await connect(ana);
    const b = await connect(ben);
    const blocking = await connect(blocker);
    const message = await say(phone, chatId, "Meet at five");

    tick();
    await putMember(late);
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(blocker),
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 2 },
      ),
    );
    const lateTab = await connect(late);

    tick(MINUTE);
    const editedAt = Date.now();
    await done(phone, editTo(chatId, message.id, "Meet at six"));

    const readers = [phone, laptop, b, blocking];
    await settled(...readers, lateTab);
    for (const tab of readers) {
      expect(latest(tab, message.id), tab.who.name).toMatchObject({
        id: message.id,
        chatId,
        n: message.n,
        at: message.at,
        from: ana.memberId,
        text: "Meet at six",
        gone: null,
        editedAt,
        hidden: tab === blocking,
      });
    }
    expect(allChanges(lateTab)).toEqual([]);
    expect(JSON.stringify(lateTab.events)).not.toContain("Meet at");

    await evictDurableObject(chapter());
    const again = await connect(ben);
    const shown = { text: "Meet at six", editedAt };
    expect(await shownIn(again, chatId, message.id)).toMatchObject(shown);
    expect((await list(again)).chats[0].last).toMatchObject(shown);
    // A connection from before the sleep still edits, and the others are told.
    tick();
    await done(laptop, editTo(chatId, message.id, "Meet at seven"));
    await settled(b);
    expect(latest(b, message.id).text).toBe("Meet at seven");
  });

  it("Confirm a message can be edited until 5 minutes after it was sent by the service's clock, and is refused after that", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    const message = await say(a, chatId, "First wording");

    tick(4 * MINUTE);
    await done(a, editTo(chatId, message.id, "Second wording"));
    tick(message.at + LIMITS.editMs - SECOND - Date.now());
    await done(a, editTo(chatId, message.id, "Last wording in time"));
    const editedAt = Date.now();

    // Counted from when it was sent, so an edit doesn't start it again.
    tick(message.at + LIMITS.editMs + SECOND - Date.now());
    await settled(b);
    const before = told(a, b);
    await refused(
      a,
      editTo(chatId, message.id, "Too late for this"),
      "edit-too-late",
    );
    await settled(a, b);
    expect(told(a, b)).toEqual(before);
    expect(await shownIn(b, chatId, message.id)).toMatchObject({
      text: "Last wording in time",
      editedAt,
    });
    expect(JSON.stringify(await everything())).not.toContain("Too late");
  });

  it("Confirm an edit sent again after 5 minutes with the words that were saved is answered as done and changes nothing", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const laptop = await connect(ana);
    const b = await connect(ben);
    const message = await say(a, chatId, "First wording");

    // The answer to this is taken to be lost, so it's sent again later.
    tick(4 * MINUTE);
    await done(a, editTo(chatId, message.id, "Saved wording"));
    const editedAt = Date.now();

    tick(message.at + LIMITS.editMs + MINUTE - Date.now());
    await settled(a, laptop, b);
    const before = told(a, laptop, b);
    await done(a, editTo(chatId, message.id, "Saved wording"));
    await settled(a, laptop, b);
    expect(told(a, laptop, b)).toEqual(before);
    expect(await shownIn(b, chatId, message.id)).toMatchObject({
      text: "Saved wording",
      editedAt,
    });
  });

  it("Confirm saving the same words again marks nothing as edited and tells nobody", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const laptop = await connect(ana);
    const b = await connect(ben);
    const message = await say(a, chatId, "Nothing wrong with this");

    tick();
    await done(a, editTo(chatId, message.id, message.text));
    await settled(a, laptop, b);
    expect(told(a, laptop, b)).toEqual([0, 0, 0]);
    expect((await shownIn(b, chatId, message.id)).editedAt).toBeNull();

    // The same for one that was edited: it keeps the time of the real edit.
    tick();
    await done(a, editTo(chatId, message.id, "Fixed"));
    const editedAt = Date.now();
    tick();
    await settled(a, laptop, b);
    const before = told(a, laptop, b);
    await done(laptop, editTo(chatId, message.id, "Fixed"));
    await settled(a, laptop, b);
    expect(told(a, laptop, b)).toEqual(before);
    expect((await shownIn(b, chatId, message.id)).editedAt).toBe(editedAt);
  });

  it("Confirm a message can't be edited to have no words", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    const message = await say(a, chatId, "Keep these words");

    for (const text of ["", "   ", " \n\t "]) {
      await refused(a, editTo(chatId, message.id, text), "empty");
    }
    await settled(b);
    expect(allChanges(b)).toEqual([]);
    expect(await shownIn(b, chatId, message.id)).toMatchObject({
      text: message.text,
      editedAt: null,
    });
  });

  for (const { what, why, bar } of barred("write")) {
    it(`Confirm someone ${what} can't edit their message but can still delete it`, async () => {
      startClock();
      const [me, ben] = four();
      const chatId = await newChat([me, ben]);
      const mine = await connect(me);
      const b = await connect(ben);
      const message = await say(mine, chatId, "Sent while they could");
      await bar(chatId, me, [ben]);

      // Well inside the 5 minutes, so it's the state that says no.
      await refused(
        mine,
        editTo(chatId, message.id, "Changed afterwards"),
        why,
        what,
      );
      await settled(b);
      expect(allChanges(b)).toEqual([]);
      expect(await shownIn(b, chatId, message.id)).toMatchObject({
        text: message.text,
        editedAt: null,
      });

      await done(mine, deletion(chatId, message.id));
      await done(mine, deletion(chatId, message.id));
      await settled(mine, b);
      for (const tab of [mine, b]) toldDeleted(tab, message);
      expect(await shownIn(b, chatId, message.id)).toMatchObject(
        deletedView(message),
      );
    });
  }
});

describe("Someone else's message", () => {
  it("Confirm nobody can edit or delete someone else's message, group admins included", async () => {
    startClock();
    const [ana, admin, member] = four();
    const chatId = uuid();
    for (const one of [ana, admin, member]) await putMember(one);
    await putChat(
      chatId,
      chatOf([seat(ana), seat(admin, { isAdmin: true }), seat(member)]),
    );
    const elsewhere = await newChat([admin, member]);
    const a = await connect(ana);
    const boss = await connect(admin);
    const other = await connect(member);
    const message = await say(a, chatId, "Only mine to change");

    for (const tab of [boss, other]) {
      await refused(
        tab,
        editTo(chatId, message.id, "Words put in their mouth"),
        "not-allowed",
        tab.who.name,
      );
      await refused(
        tab,
        deletion(chatId, message.id),
        "not-allowed",
        tab.who.name,
      );
      // Nor by naming a chat of their own.
      await refused(
        tab,
        editTo(elsewhere, message.id, "Words put in their mouth"),
        "gone",
        "through another chat",
      );
      await refused(
        tab,
        deletion(elsewhere, message.id),
        "gone",
        "through another chat",
      );
    }
    await settled(a, boss, other);
    expect(told(a, boss, other)).toEqual([0, 0, 0]);
    expect(await shownIn(a, chatId, message.id)).toMatchObject({
      text: message.text,
      gone: null,
      editedAt: null,
    });
  });

  it("Confirm editing or deleting a message that can't be seen, isn't there or is a gray line is refused as gone, and a deleted or removed one can't be edited", async () => {
    startClock();
    const [ana, me, outsider] = four();
    const chatId = await newChat([ana, me]);
    const a = await connect(ana);
    const mine = await connect(me);
    const before = await say(a, chatId, "Before they were back");
    const mineBefore = await say(mine, chatId, "Mine, from before that");
    const deleted = await say(mine, chatId, "Mine, deleted");
    const removed = await say(mine, chatId, "Mine, removed");

    // What they can read now starts at the third message.
    await putChat(
      chatId,
      chatOf(
        [seat(ana), seat(me, { periods: [{ from: deleted.at, until: null }] })],
        { version: 2 },
      ),
    );
    tick();
    const line: Line = {
      key: `made-up-line-${uuid()}`,
      at: Date.now(),
      what: "described",
    };
    await putChat(chatId, chatOf([], { version: 1 }), [line]);
    await done(mine, deletion(chatId, deleted.id));
    // Removing has no command yet, so what it leaves behind is written where
    // the messages are kept.
    await inObject((state) => {
      state.storage.sql.exec(
        "UPDATE messages SET removed_at = ? WHERE id = ?",
        Date.now(),
        removed.id,
      );
    });
    await settled(a, mine);
    const sofar = told(a, mine);

    for (const [what, id] of [
      ["someone's message from before they were back", before.id],
      ["their own from before they were back", mineBefore.id],
      ["a message that doesn't exist", uuid()],
      ["a gray line", line.key],
    ]) {
      await refused(mine, editTo(chatId, id, "Changed"), "gone", what);
      await refused(mine, deletion(chatId, id), "gone", what);
    }
    for (const [what, id] of [
      ["a deleted message", deleted.id],
      ["a removed message", removed.id],
    ]) {
      await refused(mine, editTo(chatId, id, "Brought back"), "gone", what);
    }
    await settled(a, mine);
    expect(told(a, mine)).toEqual(sofar);
    expect(await shownIn(mine, chatId, deleted.id)).toMatchObject(
      deletedView(deleted),
    );

    await putMember(outsider);
    const stranger = await connect(outsider);
    for (const about of [chatId, uuid()]) {
      await refused(
        stranger,
        editTo(about, mineBefore.id, "Changed"),
        "not-found",
        "an outsider",
      );
      await refused(
        stranger,
        deletion(about, mineBefore.id),
        "not-found",
        "an outsider",
      );
    }
  });
});

describe("Deleting", () => {
  it("Confirm a message of any age can be deleted, and everyone who could read it is told at once, someone who's out of the chat included", async () => {
    startClock();
    const [ana, ben, gone, early] = four();
    const people = [ana, ben, gone, early];
    for (const one of people) await putMember(one);
    const chatId = uuid();
    await putChat(chatId, chatOf(people.map((one) => seat(one))));
    const a = await connect(ana);
    // Out before the message was sent, so it was never theirs to read.
    const out = { inChat: false, leftHow: "removed" } as const;
    tick();
    const earlySeat = seat(early, {
      ...out,
      periods: [{ from: 1_000, until: Date.now() }],
    });
    await putChat(
      chatId,
      chatOf([seat(ana), seat(ben), seat(gone), earlySeat], { version: 2 }),
    );
    const message = await say(a, chatId, "Something regretted");
    const b = await connect(ben);
    await done(b, reactWith(chatId, message.id, "😮"));
    tick();
    const goneSeat = seat(gone, {
      ...out,
      periods: [{ from: 1_000, until: Date.now() }],
    });
    await putChat(
      chatId,
      chatOf([seat(ana), seat(ben), goneSeat, earlySeat], { version: 3 }),
    );

    tick(30 * DAY);
    const laptop = await connect(ana);
    const phone = await connect(ben);
    const after = await connect(gone);
    const never = await connect(early);

    await done(laptop, deletion(chatId, message.id));

    const readers = [laptop, phone, after];
    await settled(...readers, never);
    for (const tab of readers) toldDeleted(tab, message);
    expect(allChanges(never)).toEqual([]);

    // Twice is done both times, and it stays deleted.
    await done(laptop, deletion(chatId, message.id));
    await evictDurableObject(chapter());
    for (const who of [ana, ben, gone]) {
      const tab = await connect(who);
      expect(await shownIn(tab, chatId, message.id), who.name).toMatchObject(
        deletedView(message),
      );
      expect((await list(tab)).chats[0].last, who.name).toMatchObject(
        deletedView(message),
      );
    }
  });

  it("Confirm someone who is out of a chat is not sent later edits and reactions", async () => {
    startClock();
    const [ana, ben, gone] = four();
    const chatId = await newChat([ana, ben, gone]);
    const a = await connect(ana);
    const b = await connect(ben);
    const after = await connect(gone);
    const message = await say(a, chatId, "Said while all three were in");
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(gone, {
            inChat: false,
            leftHow: "removed",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
        ],
        { version: 2 },
      ),
    );

    await done(a, editTo(chatId, message.id, "Changed after they went"));
    await done(b, reactWith(chatId, message.id, "👍"));
    await settled(b, after);
    expect(latest(b, message.id)).toMatchObject({
      text: "Changed after they went",
      reactions: [by("👍", ben)],
    });
    expect(allChanges(after)).toEqual([]);

    await done(a, deletion(chatId, message.id));
    await settled(after);
    toldDeleted(after, message);
  });

  it("Confirm someone who is out of a chat sees the reactions made before they went and none made after, however they load it", async () => {
    startClock();
    const [ana, ben, cam, dee] = four();
    const leaver = person("Made Up Eve");
    const removed = person("Made Up Fay");
    const chatId = await newChat([ana, ben, cam, dee, leaver, removed]);
    const a = await connect(ana);
    const b = await connect(ben);
    const c = await connect(cam);
    const d = await connect(dee);
    const message = await say(a, chatId, "Who's coming?");
    tick(MINUTE);
    await done(a, reactWith(chatId, message.id, "👍"));
    tick(MINUTE);
    await done(b, reactWith(chatId, message.id, "😮"));

    tick(MINUTE);
    const left = Date.now();
    const stayed = [ana, ben, cam, dee].map((one) => seat(one));
    const out = (who: typeof leaver, leftHow: "left" | "removed") =>
      seat(who, {
        inChat: false,
        leftHow,
        periods: [{ from: 1_000, until: left }],
      });
    await putChat(
      chatId,
      chatOf([...stayed, out(leaver, "left"), out(removed, "removed")], {
        version: 2,
      }),
    );

    // One under an emoji that was already there, and one under a new one.
    tick(MINUTE);
    await done(c, reactWith(chatId, message.id, "👍"));
    tick(MINUTE);
    await done(d, reactWith(chatId, message.id, "😂"));

    /**
     * Expects these reactions on opening the chat, and on the list too for
     * someone whose list still has it: one who left on their own doesn't.
     */
    const sees = async (
      who: typeof ana,
      expected: ReturnType<typeof by>[],
      { listed = true } = {},
    ) => {
      const sorted = (all: ReturnType<typeof by>[]) =>
        [...all].sort((one, two) => one.emoji.localeCompare(two.emoji));
      const tab = await connect(who);
      const opened = await shownIn(tab, chatId, message.id);
      expect(sorted(reactionsOf(opened)), `${who.name}, opened`).toEqual(
        sorted(expected),
      );
      if (!listed) return;
      const last = (await list(tab)).chats[0].last as typeof opened;
      expect(last.id, `${who.name}, the list`).toBe(message.id);
      expect(sorted(reactionsOf(last)), `${who.name}, the list`).toEqual(
        sorted(expected),
      );
    };
    const asLeft = [by("👍", ana), by("😮", ben)];
    const all = [by("👍", ana, cam), by("😮", ben), by("😂", dee)];

    await sees(ben, all);
    await sees(leaver, asLeft, { listed: false });
    await sees(removed, asLeft);

    tick(MINUTE);
    const back = (who: typeof leaver) =>
      seat(who, {
        periods: [
          { from: 1_000, until: left },
          { from: Date.now(), until: null },
        ],
      });
    await putChat(
      chatId,
      chatOf([...stayed, back(leaver), back(removed)], { version: 3 }),
    );
    await sees(leaver, all);
    await sees(removed, all);
  });

  it("Confirm someone who is out of a chat sees each message as it was worded when they left, however they load it", async () => {
    startClock();
    const [ana, ben, gone] = four();
    const chatId = await newChat([ana, ben, gone]);
    const a = await connect(ana);
    const untouched = await say(a, chatId, "Worded this way when they left");
    const message = await say(a, chatId, "First wording");
    tick();
    await done(a, editTo(chatId, message.id, "Second wording"));
    tick();
    const lastEditBefore = Date.now();
    await done(a, editTo(chatId, message.id, "Third wording"));
    tick();
    const left = Date.now();
    const goneSeat = seat(gone, {
      inChat: false,
      leftHow: "removed",
      periods: [{ from: 1_000, until: left }],
    });
    await putChat(
      chatId,
      chatOf([seat(ana), seat(ben), goneSeat], { version: 2 }),
    );
    tick();
    const editedAfter = Date.now();
    await done(a, editTo(chatId, untouched.id, "Reworded after they went"));
    await done(a, editTo(chatId, message.id, "Fourth wording"));

    const after = await connect(gone);
    const asLeft = { text: "Third wording", editedAt: lastEditBefore };
    expect(await shownIn(after, chatId, message.id)).toMatchObject(asLeft);
    const unchanged = await shownIn(after, chatId, untouched.id);
    expect(unchanged).toMatchObject({ text: untouched.text, editedAt: null });
    expect((await list(after)).chats[0].last).toMatchObject({
      id: message.id,
      ...asLeft,
    });

    // Someone still in it sees the current words.
    const b = await connect(ben);
    expect(await shownIn(b, chatId, message.id)).toMatchObject({
      text: "Fourth wording",
      editedAt: editedAfter,
    });
    expect((await list(b)).chats[0].last).toMatchObject({
      text: "Fourth wording",
    });

    // And so does the one who left, once they're back in.
    tick();
    const backSeat = seat(gone, {
      periods: [
        { from: 1_000, until: left },
        { from: Date.now(), until: null },
      ],
    });
    await putChat(
      chatId,
      chatOf([seat(ana), seat(ben), backSeat], { version: 3 }),
    );
    const back = await connect(gone);
    expect(await shownIn(back, chatId, message.id)).toMatchObject({
      text: "Fourth wording",
      editedAt: editedAfter,
    });
    expect(await shownIn(back, chatId, untouched.id)).toMatchObject({
      text: "Reworded after they went",
    });
  });
});

describe("A message sent again", () => {
  it("Confirm a message sent again after it was edited or deleted is answered as it is now, never with its old words", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const phone = await connect(ana);
    const laptop = await connect(ana);
    const b = await connect(ben);

    // The answer to this is taken to be lost, so the phone goes on showing
    // these words and sends them again.
    const sending = sendCommand(chatId, "zebrafinch as first sent");
    const { messageId } = sending;
    const first = await phone.ask(sending);
    expect(first).toMatchObject({ type: "sent", messageId });
    const { n, at } = first as Extract<typeof first, { type: "sent" }>;
    const again = () => ({ ...sending, requestId: uuid() });
    const heard = () => b.events.filter((e) => e.type !== "refused").length;

    tick();
    const editedAt = Date.now();
    await done(laptop, editTo(chatId, messageId, "narwhal as edited"));
    await settled(b);
    const beforeFirstRepeat = heard();

    tick();
    const afterEdit = again();
    const edited = await phone.ask(afterEdit);
    expect(edited).toMatchObject({
      type: "sent",
      requestId: afterEdit.requestId,
      chatId,
      messageId,
      n,
      at,
      message: {
        id: messageId,
        chatId,
        n,
        at,
        from: ana.memberId,
        text: "narwhal as edited",
        editedAt,
        gone: null,
      },
    });
    expect(JSON.stringify(edited)).not.toContain("zebrafinch");
    await settled(b);
    expect(heard(), "Ben, after the first repeat").toBe(beforeFirstRepeat);

    await done(laptop, deletion(chatId, messageId));
    await settled(b);
    const beforeSecondRepeat = heard();

    tick();
    const afterDeletion = again();
    const deleted = await phone.ask(afterDeletion);
    expect(deleted).toMatchObject({
      type: "sent",
      requestId: afterDeletion.requestId,
      chatId,
      messageId,
      n,
      at,
      message: { id: messageId, n, at, text: "", gone: "deleted" },
    });
    for (const word of ["zebrafinch", "narwhal"]) {
      expect(JSON.stringify(deleted), word).not.toContain(word);
    }
    await settled(b);
    expect(heard(), "Ben, after the second repeat").toBe(beforeSecondRepeat);

    const opened = await openChat(b, chatId);
    expect(opened.items.map((item) => item.id)).toEqual([messageId]);
  });
});

describe("What a change leaves alone", () => {
  it("Confirm a reaction, an edit or a deletion makes no chat unread and moves none", async () => {
    startClock();
    const [ana, ben] = four();
    const quiet = await newChat([ana, ben], { name: "Made Up Older" });
    const newest = await newChat([ana, ben], { name: "Made Up Newer" });
    const a = await connect(ana);
    const b = await connect(ben);
    const first = await say(a, quiet, "In the older chat");
    const second = await say(a, quiet, "Its last message");
    const third = await say(a, newest, "In the newer chat");
    await read(b, quiet, second.id);
    await read(b, newest, third.id);
    const state = async (tab: Tab) => {
      const listed = await list(tab);
      return {
        unread: listed.unread,
        chats: listed.chats.map((chat) => ({
          chatId: chat.chatId,
          movedAt: chat.movedAt,
          unread: chat.you.unread,
          markedUnread: chat.you.markedUnread,
          last: chat.last?.id,
        })),
      };
    };
    const before = [await state(a), await state(b)];
    const messagesSent = () =>
      [a, b].map(
        (tab) => tab.events.filter((e) => e.type === "message").length,
      );
    const sent = messagesSent();

    const same = async (after: string) => {
      await settled(a, b);
      expect(messagesSent(), after).toEqual(sent);
      // A chat that comes with a change says the same as the list did.
      for (const [i, tab] of [a, b].entries()) {
        for (const event of tab.events) {
          if (event.type !== "changed" || !event.messages.length) continue;
          if (!event.chat) continue;
          expect(
            before[i].chats.find((one) => one.chatId === event.chatId),
            after,
          ).toMatchObject({
            movedAt: event.chat.movedAt,
            unread: event.chat.you.unread,
            last: event.chat.last?.id,
          });
        }
      }
      expect([await state(a), await state(b)], after).toEqual(before);
    };

    tick(MINUTE);
    await done(b, reactWith(quiet, second.id, "👍"));
    await same("a reaction");
    tick();
    await done(a, editTo(quiet, second.id, "Its last message, fixed"));
    await same("an edit");
    tick();
    await done(a, deletion(quiet, first.id));
    await same("a deletion");
    tick();
    await done(a, deletion(quiet, second.id));
    await same("deleting the last message");
    for (const tab of [a, b]) {
      toldDeleted(tab, first);
      toldDeleted(tab, second);
    }
    expect((await list(b)).chats[1].last).toMatchObject(deletedView(second));
  });

  it("Confirm deleting a message someone hadn't read lowers their unread count and shows it as deleted on their list", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    const said = [
      await say(a, chatId, "Unread one"),
      await say(a, chatId, "Unread two"),
      await say(a, chatId, "Unread three"),
    ];
    const movedAt = said[2].at;
    const mine = async () => {
      const listed = await list(b);
      return { total: listed.unread, chat: listed.chats[0] };
    };
    expect((await mine()).chat.you.unread).toBe(3);

    tick(MINUTE);
    await done(a, deletion(chatId, said[0].id));
    await settled(b);
    expect(toldDeleted(b, said[0])).toMatchObject({ you: { unread: 2 } });
    expect((await mine()).chat.you.unread).toBe(2);
    expect((await openChat(b, chatId)).firstUnread).toBe(said[1].id);

    await done(a, deletion(chatId, said[2].id));
    await settled(b);
    expect(toldDeleted(b, said[2])).toMatchObject({
      movedAt,
      you: { unread: 1 },
      last: deletedView(said[2]),
    });
    expect(await mine()).toMatchObject({
      total: 1,
      chat: { movedAt, you: { unread: 1 }, last: deletedView(said[2]) },
    });

    await done(a, deletion(chatId, said[1].id));
    await settled(b);
    expect(toldDeleted(b, said[1])).toMatchObject({
      movedAt,
      you: { unread: 0 },
    });
    expect(await mine()).toMatchObject({
      total: 0,
      chat: { movedAt, you: { unread: 0 } },
    });
  });
});

describe("Words that are gone", () => {
  it("Confirm deleted words and earlier wording are never sent to anyone, however the chat is loaded", async () => {
    startClock();
    const [ana, ben, gone] = four();
    const chatId = await newChat([ana, ben, gone]);
    const a = await connect(ana);
    const b = await connect(ben);
    const g = await connect(gone);
    const first = await say(a, chatId, "An ordinary start");
    const edited = await say(a, chatId, "zebrafinch was the first wording");
    const deleted = await say(a, chatId, "quokka was never meant to stay");
    const last = await say(b, chatId, "An ordinary end");
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(gone, {
            inChat: false,
            leftHow: "removed",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
        ],
        { version: 2 },
      ),
    );
    /** Where each open tab has got to, once all sent so far has arrived. */
    const mark = async () => {
      await settled(a, b, g);
      return new Map([a, b, g].map((tab) => [tab, tab.events.length]));
    };

    // A wording is rightly sent while it's the message's words, so each is
    // searched for only in what follows its replacement, that event included.
    const firstReplaced = await mark();
    await done(a, editTo(chatId, edited.id, "narwhal was the second wording"));
    await settled(a, b);
    for (const tab of [a, b]) {
      expect(latest(tab, edited.id).text).toBe(
        "narwhal was the second wording",
      );
    }
    const secondReplaced = await mark();
    await done(a, editTo(chatId, edited.id, "The final wording"));
    await settled(a, b);
    for (const tab of [a, b]) {
      expect(latest(tab, edited.id).text).toBe("The final wording");
    }
    const beforeDeletion = await mark();
    await done(a, deletion(chatId, deleted.id));
    await settled(a, b, g);
    for (const tab of [a, b, g]) toldDeleted(tab, deleted);
    // Someone who's out of the chat is told of the deletion and neither edit.
    expect(changesOf(g, edited.id)).toEqual([]);

    const loads = async (tab: Tab) => {
      const all = await list(tab);
      expect(all.chats).toHaveLength(1);
      await openChat(tab, chatId);
      await openChat(tab, chatId, edited.id);
      await older(tab, chatId, last.id);
      await newer(tab, chatId, first.id);
      await read(tab, chatId, first.id);
    };
    for (const tab of [a, b, g]) await loads(tab);
    // Reconnecting, after the object has slept.
    await evictDurableObject(chapter());
    const back = [];
    for (const who of [ana, ben, gone]) {
      const tab = await connect(who);
      await loads(tab);
      back.push(tab);
    }

    for (const tab of [a, b, g, ...back]) await settled(tab);
    const never = (tab: Tab, word: string, from = 0) =>
      expect(
        JSON.stringify(tab.events.slice(from)),
        `${word}, to ${tab.who.name}`,
      ).not.toContain(word);
    // Whoever is out keeps the wording they left with, which was the first.
    const theirs = [g, back[2]];
    for (const tab of [a, b, g]) {
      if (tab !== g) never(tab, "zebrafinch", firstReplaced.get(tab));
      never(tab, "narwhal", secondReplaced.get(tab));
      never(tab, "quokka", beforeDeletion.get(tab));
    }
    never(g, "narwhal", firstReplaced.get(g));
    for (const tab of back) {
      for (const word of ["zebrafinch", "narwhal", "quokka"]) {
        if (word !== "zebrafinch" || !theirs.includes(tab)) never(tab, word);
      }
    }
    for (const tab of theirs) {
      expect(await shownIn(tab, chatId, edited.id)).toMatchObject({
        text: edited.text,
        editedAt: null,
      });
    }
  });

  it("Confirm a deleted message's words and earlier wording are erased 14 days after it's deleted, and its row stays", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const message = await say(a, chatId, "zebrafinch, the first wording");
    await done(a, editTo(chatId, message.id, "narwhal, the second"));
    tick();
    await done(a, editTo(chatId, message.id, "quokka, the last"));
    const kept = await say(a, chatId, "pangolin, before its fix");
    await done(a, editTo(chatId, kept.id, "axolotl, after its fix"));

    // The 14 days run from the deletion, however old the message is.
    tick(20 * DAY);
    const b = await connect(ben);
    await done(b, reactWith(chatId, message.id, "👍"));
    const writer = await connect(ana);
    await done(writer, deletion(chatId, message.id));
    const deletedAt = Date.now();
    closeTabs();

    const held = async () => {
      const tables = await everything();
      const row = tables.messages.find(
        (one) => (one as { id: string }).id === message.id,
      ) as { text: string | null; deleted_at: number | null } | undefined;
      return {
        row,
        all: JSON.stringify(tables),
        earlier: JSON.stringify(tables.earlier_wording),
      };
    };
    const stillThere = async (when: string) => {
      const { row, earlier } = await held();
      expect(row?.text, when).toBe("quokka, the last");
      expect(earlier, when).toContain("zebrafinch");
      expect(earlier, when).toContain("narwhal");
    };
    await stillThere("just after deleting");

    // Deleting it again doesn't start the 14 days again.
    tick(10 * DAY);
    const later = await connect(ana);
    await done(later, deletion(chatId, message.id));
    closeTabs();

    tick(deletedAt + 14 * DAY - MINUTE - Date.now());
    await runDurableObjectAlarm(chapter());
    await stillThere("a minute before the 14 days are over");

    // What's waiting to be done is still known after a sleep.
    await evictDurableObject(chapter());
    tick(2 * MINUTE);
    await runDurableObjectAlarm(chapter());

    const { row, all } = await held();
    expect(row, "the row stays").toBeDefined();
    expect(row!.text).toBeNull();
    expect(row!.deleted_at).toBe(deletedAt);
    for (const word of ["zebrafinch", "narwhal", "quokka"]) {
      expect(all, word).not.toContain(word);
    }
    // Nothing of a message that wasn't deleted goes with it.
    expect(all).toContain("pangolin");
    expect(all).toContain("axolotl");

    const again = await connect(ben);
    expect(await shownIn(again, chatId, message.id)).toMatchObject(
      deletedView(message),
    );
    await done(await connect(ana), deletion(chatId, message.id));
  });
});

describe("Two changes to one message at once", () => {
  /** Sends both without waiting in between, and gives back both answers. */
  const together = (...asks: [Tab, Parameters<Tab["ask"]>[0]][]) =>
    Promise.all(asks.map(([tab, command]) => tab.ask(command)));

  /** Every tab was last told what opening the chat again shows its member. */
  async function agree(chatId: string, messageId: string, tabs: Tab[]) {
    await settled(...tabs);
    for (const tab of tabs) {
      const last = latest(tab, messageId);
      expect(last, tab.who.name).toEqual(await shownIn(tab, chatId, messageId));
    }
    for (const tab of tabs) {
      expect(latest(tab, messageId), tab.who.name).toEqual(
        latest(tabs[0], messageId),
      );
    }
    return latest(tabs[0], messageId);
  }

  it("Confirm every screen ends with the same message after two tabs change it at once", async () => {
    startClock();
    const [ana, ben, cam] = four();
    const chatId = await newChat([ana, ben, cam]);
    const phone = await connect(ana);
    const laptop = await connect(ana);
    const b = await connect(ben);
    const c = await connect(cam);
    const tabs = [phone, laptop, b, c];
    const message = await say(phone, chatId, "As first sent");
    const isDone = { type: "done" };

    tick();
    expect(
      await together(
        [phone, editTo(chatId, message.id, "From the phone")],
        [laptop, editTo(chatId, message.id, "From the laptop")],
      ),
    ).toMatchObject([isDone, isDone]);
    const edited = await agree(chatId, message.id, tabs);
    expect(["From the phone", "From the laptop"]).toContain(edited.text);

    tick();
    expect(
      await together(
        [b, reactWith(chatId, message.id, "👍")],
        [c, reactWith(chatId, message.id, "😂")],
      ),
    ).toMatchObject([isDone, isDone]);
    const reacted = await agree(chatId, message.id, tabs);
    expect(reacted.reactions.map((one) => one.emoji).sort()).toEqual(
      ["👍", "😂"].sort(),
    );

    // One person in two tabs still has one reaction.
    tick();
    expect(
      await together(
        [phone, reactWith(chatId, message.id, "🎉")],
        [laptop, reactWith(chatId, message.id, "😢")],
      ),
    ).toMatchObject([isDone, isDone]);
    const once = await agree(chatId, message.id, tabs);
    expect(
      once.reactions.flatMap((one) =>
        one.memberIds.filter((id) => id === ana.memberId),
      ),
    ).toHaveLength(1);

    // Whichever of the two arrives first, it ends deleted.
    tick();
    const [gone] = await together(
      [phone, deletion(chatId, message.id)],
      [laptop, editTo(chatId, message.id, "Edited as it was deleted")],
      [b, reactWith(chatId, message.id, "❤️")],
    );
    expect(gone).toMatchObject(isDone);
    expect(await agree(chatId, message.id, tabs)).toMatchObject(
      deletedView(message),
    );
    for (const tab of tabs) {
      toldDeleted(tab, message);
      const versions = changesOf(tab, message.id);
      const first = versions.findIndex((one) => one.gone === "deleted");
      for (const after of versions.slice(first)) {
        expect(after, tab.who.name).toMatchObject(deletedView(message));
      }
    }
  });
});
