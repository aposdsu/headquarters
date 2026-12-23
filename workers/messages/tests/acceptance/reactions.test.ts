// Reacting to a message: one emoji each, who is told, what each person sees of
// it, and who may.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Line } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  putMember,
  uuid,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  list,
  newChat,
  older,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "./helpers.ts";
import {
  allChanges,
  barred,
  by,
  changesOf,
  deletion,
  done,
  latest,
  reactionsOf,
  reactWith,
  refused,
  settled,
  shownIn,
} from "./changing.ts";

beforeEach(begin);
afterEach(end);

const four = () =>
  [
    person("Made Up Ana"),
    person("Made Up Ben"),
    person("Made Up Cam"),
    person("Made Up Dee"),
  ] as const;

describe("A reaction", () => {
  it("Confirm a reaction is counted on every tab of everyone who can read the message, the sender's own included, and nobody else's", async () => {
    startClock();
    const [ana, ben, late, outsider] = four();
    const chatId = await newChat([ana, ben]);
    await newChat([outsider]);
    const writer = await connect(ana);
    const message = await say(writer, chatId, "Practice moved to six");

    // Added after it was sent, so it was never theirs to read.
    tick();
    await putMember(late);
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 2 },
      ),
    );
    const phone = await connect(ben);
    const laptop = await connect(ben);
    const lateTab = await connect(late);
    const stranger = await connect(outsider);

    await done(phone, reactWith(chatId, message.id, "❤️"));

    const readers = [writer, phone, laptop];
    await settled(...readers, lateTab, stranger);
    for (const tab of readers) {
      expect(latest(tab, message.id), tab.who.name).toMatchObject({
        kind: "message",
        id: message.id,
        chatId,
        n: message.n,
        at: message.at,
        from: ana.memberId,
        text: message.text,
        gone: null,
        editedAt: null,
        reactions: [by("❤️", ben)],
      });
    }
    expect(allChanges(lateTab, stranger)).toEqual([]);

    // It's still there for a connection made after the object has slept.
    await evictDurableObject(chapter());
    const again = await connect(ana);
    expect(reactionsOf(await shownIn(again, chatId, message.id))).toEqual([
      by("❤️", ben),
    ]);
    expect((await list(again)).chats[0].last).toMatchObject({
      reactions: [by("❤️", ben)],
    });
    // And the connections from before still react and are told.
    await done(writer, reactWith(chatId, message.id, "❤️"));
    await settled(laptop);
    expect(reactionsOf(latest(laptop, message.id))).toEqual([
      by("❤️", ana, ben),
    ]);
  });

  it("Confirm each person has one reaction on a message: another replaces it, the same one twice changes nothing, and taking it back removes it", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const b = await connect(ben);
    const message = await say(a, chatId, "Bring snacks");
    const other = await say(a, chatId, "And water");
    const shown = async () => reactionsOf(await shownIn(a, chatId, message.id));

    tick();
    await done(b, reactWith(chatId, message.id, "👍"));
    await done(b, reactWith(chatId, other.id, "👍"));
    tick();
    await done(a, reactWith(chatId, message.id, "👍"));
    expect(await shown()).toEqual([by("👍", ana, ben)]);

    tick();
    await done(b, reactWith(chatId, message.id, "😂"));
    await settled(a);
    const replaced = [by("👍", ana), by("😂", ben)];
    expect(reactionsOf(latest(a, message.id))).toEqual(replaced);
    expect(await shown()).toEqual(replaced);

    tick();
    await done(b, reactWith(chatId, message.id, "😂"));
    await settled(a);
    expect(reactionsOf(latest(a, message.id))).toEqual(replaced);
    expect(await shown()).toEqual(replaced);

    await done(b, reactWith(chatId, message.id, null));
    await settled(a);
    expect(reactionsOf(latest(a, message.id))).toEqual([by("👍", ana)]);
    expect(await shown()).toEqual([by("👍", ana)]);
    // Taking back what isn't there changes nothing either.
    await done(b, reactWith(chatId, message.id, null));
    expect(await shown()).toEqual([by("👍", ana)]);
    await done(a, reactWith(chatId, message.id, null));
    await settled(b);
    expect(latest(b, message.id).reactions).toEqual([]);
    expect(await shown()).toEqual([]);

    // Each message has its own.
    expect(reactionsOf(await shownIn(a, chatId, other.id))).toEqual([
      by("👍", ben),
    ]);
  });

  it("Confirm a reaction is exactly one emoji, and words or two emoji are refused", async () => {
    startClock();
    const [ana, ben] = four();
    const chatId = await newChat([ana, ben]);
    const a = await connect(ana);
    const message = await say(a, chatId, "Which one");

    for (const emoji of [
      "",
      "ok",
      "1",
      "👍👍",
      "👍 ",
      "👍 nice",
      "<b>",
      "😂🎉",
    ]) {
      await refused(
        a,
        reactWith(chatId, message.id, emoji),
        "bad-request",
        JSON.stringify(emoji),
      );
    }
    expect((await shownIn(a, chatId, message.id)).reactions).toEqual([]);

    // One emoji can be several code points.
    for (const emoji of ["👍🏽", "👨‍👩‍👧‍👦", "🇺🇸", "1️⃣", "❤️"]) {
      tick();
      await done(a, reactWith(chatId, message.id, emoji));
      expect(reactionsOf(await shownIn(a, chatId, message.id)), emoji).toEqual([
        by(emoji, ana),
      ]);
    }
  });

  it("Confirm reactions list the most used first, then whichever was used first", async () => {
    startClock();
    const [ana, ben, cam, dee] = four();
    const chatId = await newChat([ana, ben, cam, dee]);
    const [a, b, c, d] = [
      await connect(ana),
      await connect(ben),
      await connect(cam),
      await connect(dee),
    ];
    const message = await say(a, chatId, "We won");

    // Used in an order that sorting by the emoji themselves wouldn't give.
    tick();
    await done(a, reactWith(chatId, message.id, "🎉"));
    tick();
    await done(b, reactWith(chatId, message.id, "❤️"));
    tick();
    await done(c, reactWith(chatId, message.id, "😂"));
    await settled(a);
    expect(reactionsOf(latest(a, message.id))).toEqual([
      by("🎉", ana),
      by("❤️", ben),
      by("😂", cam),
    ]);

    tick();
    await done(d, reactWith(chatId, message.id, "😂"));
    await settled(a);
    const most = [by("😂", cam, dee), by("🎉", ana), by("❤️", ben)];
    expect(reactionsOf(latest(a, message.id))).toEqual(most);
    expect(reactionsOf(await shownIn(b, chatId, message.id))).toEqual(most);
  });

  it("Confirm someone sees no reaction from a person they blocked, in the names or the count", async () => {
    startClock();
    const [me, blocked, friend, writer] = four();
    const chatId = await newChat(
      [me, blocked, friend, writer],
      {},
      { [me.memberId]: { blocked: [blocked.memberId] } },
    );
    const [mine, theirs, friends, w] = [
      await connect(me),
      await connect(blocked),
      await connect(friend),
      await connect(writer),
    ];
    const message = await say(w, chatId, "Who's in");
    const newest = await say(w, chatId, "Tell me by Friday");

    tick();
    await done(theirs, reactWith(chatId, message.id, "👍"));
    await done(theirs, reactWith(chatId, newest.id, "🎉"));
    await settled(mine);
    for (const change of allChanges(mine)) {
      expect(change.reactions).toEqual([]);
    }
    tick();
    await done(friends, reactWith(chatId, message.id, "👍"));
    await settled(mine, friends, w);

    expect(reactionsOf(latest(mine, message.id))).toEqual([by("👍", friend)]);
    for (const tab of [friends, w]) {
      expect(reactionsOf(latest(tab, message.id)), tab.who.name).toEqual([
        by("👍", blocked, friend),
      ]);
    }

    // Opened, gone back to and listed, after the object has slept too.
    await evictDurableObject(chapter());
    const opened = await openChat(mine, chatId);
    expect(opened.items).toMatchObject([
      { reactions: [by("👍", friend)] },
      { reactions: [] },
    ]);
    expect((await older(mine, chatId, newest.id)).items).toMatchObject([
      { reactions: [by("👍", friend)] },
    ]);
    expect((await list(mine)).chats[0].last).toMatchObject({ reactions: [] });
    expect((await list(w)).chats[0].last).toMatchObject({
      reactions: [by("🎉", blocked)],
    });
    for (const change of allChanges(mine)) {
      expect(JSON.stringify(change.reactions)).not.toContain(blocked.memberId);
    }

    // Blocking someone later hides what they had already added.
    await putMember(me, {
      version: 2,
      blocked: [blocked.memberId, friend.memberId],
    });
    expect((await shownIn(mine, chatId, message.id)).reactions).toEqual([]);
  });
});

describe("Who may react", () => {
  for (const { what, why, bar } of barred("react")) {
    it(`Confirm someone ${what} can't add, change or take back a reaction`, async () => {
      startClock();
      const [me, ben] = four();
      const chatId = await newChat([me, ben]);
      const mine = await connect(me);
      const b = await connect(ben);
      const message = await say(b, chatId, "Before anything changed");
      await done(mine, reactWith(chatId, message.id, "👍"));
      await bar(chatId, me, [ben]);
      await settled(b);
      const told = changesOf(b, message.id).length;

      for (const emoji of ["😂", "👍", null]) {
        await refused(mine, reactWith(chatId, message.id, emoji), why, what);
      }

      await settled(b);
      expect(changesOf(b, message.id)).toHaveLength(told);
      // Asked by the one who sees it either way.
      expect(reactionsOf(latest(b, message.id))).toEqual([by("👍", me)]);
    });
  }

  it("Confirm a reaction to a message that can't be seen, isn't there, was deleted or removed, or is a gray line is refused as gone", async () => {
    startClock();
    const [ana, me, outsider] = four();
    const chatId = await newChat([ana, me]);
    const elsewhere = await newChat([ana, me]);
    const a = await connect(ana);
    const before = await say(a, chatId, "Before they were back");
    const deleted = await say(a, chatId, "To be deleted");
    const removed = await say(a, chatId, "To be removed");
    const other = await say(a, elsewhere, "In another chat");

    // Their time in the chat now starts after the first message.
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
    await done(a, deletion(chatId, deleted.id));
    // Removing has no command yet, so what it leaves behind is written where
    // the messages are kept.
    await inObject((state) => {
      state.storage.sql.exec(
        "UPDATE messages SET removed_at = ? WHERE id = ?",
        Date.now(),
        removed.id,
      );
    });
    const mine = await connect(me);
    await settled(a);
    const told = allChanges(a, mine).length;

    for (const [what, id] of [
      ["a message from before they joined", before.id],
      ["a message that doesn't exist", uuid()],
      ["a deleted message", deleted.id],
      ["a removed message", removed.id],
      ["another chat's message", other.id],
      ["a gray line", line.key],
    ]) {
      await refused(mine, reactWith(chatId, id, "👍"), "gone", what);
    }
    await settled(a, mine);
    expect(allChanges(a, mine)).toHaveLength(told);

    // Someone never in the chat is told what a chat that doesn't exist says.
    await putMember(outsider);
    const stranger = await connect(outsider);
    for (const about of [chatId, uuid()]) {
      await refused(
        stranger,
        reactWith(about, before.id, "👍"),
        "not-found",
        "an outsider",
      );
    }
  });
});
