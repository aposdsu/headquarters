import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dropsMention,
  matching,
  mentionsFor,
  mentionsIn,
  pickedPlaces,
  typingAt,
} from "@/app/(app)/(shell)/messages/mentioning/model";
import { changingOf } from "@/app/(app)/(shell)/messages/changing/model";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import { moved, pieces } from "@/app/(app)/(shell)/messages/words";
import type { Typed } from "@/lib/messages/drafts";
import { mentionsKept } from "@/lib/messages/mentions";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

const named = (name: string, memberId = name) => ({ memberId, name });

describe("typing a name", () => {
  it("begins at an @, wherever it is, but not inside an address", () => {
    const at = (text: string) => typingAt(text, text.length);
    expect(at("@")).toEqual({ from: 0, words: "" });
    expect(at("Hi (@Jordan L")).toEqual({ from: 4, words: "Jordan L" });
    expect(typingAt("Ask @Jo today", 7)).toEqual({ from: 4, words: "Jo" });
    expect(at("maya@sdsu")).toBeNull();
    expect(at("see you @ the gym")).toBeNull();
    expect(at("@Jo\nand")).toBeNull();
  });

  it("finds part of a first or last name, with or without accents, those it begins first", () => {
    const people = ["Marjorie Bell", "Ana Jordan", "Jordan Lee", "José Núñez"];
    const found = (words: string) =>
      matching(
        people.map((name) => named(name)),
        words,
      ).map((one) => one.name);
    expect(found("jor")).toEqual(["Jordan Lee", "Ana Jordan", "Marjorie Bell"]);
    expect(found("nunez")).toEqual(["José Núñez"]);
    expect(found("Núñ")).toEqual(["José Núñez"]);
    expect(found("jordan l")).toEqual(["Jordan Lee"]);
    expect(found("Jordan Lee ")).toEqual([]);
  });
});

describe("words that were chosen", () => {
  const ana = "@Ana Cruz";
  const after = (before: string, now: string, from = before.indexOf(ana)) =>
    moved([{ from, words: ana }], before, now);

  it("stay chosen while what's around them changes", () => {
    expect(after("@Ana Cruz ", "@Ana Cruz L")).toEqual([
      { from: 0, words: ana },
    ]);
    expect(after("@Ana Cruz", "Hi @Ana Cruz")).toEqual([
      { from: 3, words: ana },
    ]);
    expect(after("Hi @Ana Cruz ", "@Ana Cruz ")).toEqual([
      { from: 0, words: ana },
    ]);
  });

  it("aren't once they're changed or gone", () => {
    expect(after("@Ana Cruz", "@Ana Cru")).toEqual([]);
    expect(after("Hi @Ana Cruz!", "Hi !")).toEqual([]);
    expect(after("@Ana Cruz ", "")).toEqual([]);
  });
});

describe("the mentions in some words", () => {
  it("are kept where their words fit, and never two in the same place", () => {
    const names: Record<string, string> = { ben: "Ben", ito: "Ben Ito" };
    const kept = (...asked: [memberId: string, length: number][]) =>
      mentionsKept(
        "@Ben Ito",
        asked.map(([memberId, length]) => ({ memberId, start: 0, length })),
        (memberId, words) => names[memberId] === words,
      ).map((one) => one.memberId);
    expect(kept(["ben", 8], ["ito", 4])).toEqual([]);
    expect(kept(["ito", 8], ["ben", 4])).toEqual(["ito"]);
  });

  it("are whole names after an @, the longest one, and of two alike the one picked", () => {
    const people = [
      named("Jo Ann"),
      named("Jo Ann Lee"),
      named("Alex Kim", "one"),
      named("Alex Kim", "two"),
    ];
    const found = (text: string, picked = {}) =>
      mentionsIn(text, people, picked).map(({ memberId, start, length }) => [
        memberId,
        text.slice(start, start + length),
      ]);
    expect(found("@Jo Ann Lee, @Jo Ann! @Jo Anne @Jo me@Jo Ann")).toEqual([
      ["Jo Ann Lee", "@Jo Ann Lee"],
      ["Jo Ann", "@Jo Ann"],
    ]);
    expect(found("@Alex Kim")).toEqual([["one", "@Alex Kim"]]);
    expect(found("@Alex Kim", { "Alex Kim": "two" })).toEqual([
      ["two", "@Alex Kim"],
    ]);
  });

  it("are drawn apart from the words and links around them, and not past what's folded", () => {
    const text = "See a.com, @Jo Lee and @Al";
    const mentions = [
      { memberId: "jo", start: 11, length: 7 },
      { memberId: "al", start: 23, length: 3 },
    ];
    expect(pieces(text, mentions)).toEqual([
      { text: "See " },
      { text: "a.com", href: "https://a.com", newTab: true },
      { text: ", " },
      { text: "@Jo Lee", memberId: "jo" },
      { text: " and " },
      { text: "@Al", memberId: "al" },
    ]);
    expect(pieces(text.slice(0, 24), mentions).at(-1)).toEqual({
      text: " and @",
    });
  });
});

describe("a mention that arrives", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = () => vi.advanceTimersByTimeAsync(10);

  it("isn't one any more once its message is edited or deleted, though it isn't loaded", async () => {
    const service = createStandIn();
    const mine = createModel();
    mine.start(service.connect(MEMBERS.maya), MEMBERS.maya);
    const theirs = createModel();
    theirs.start(service.connect(MEMBERS.hannah), MEMBERS.hannah);
    const chatId = CHATS.formal;
    theirs.open(chatId);
    await settle();
    const dropped: string[] = [];
    mine.onEvent((event) => {
      for (const { id } of theirs.state.rooms[chatId]!.items)
        if (dropsMention(event, id, MEMBERS.maya)) dropped.push(id);
    });
    const maya = theirs.state.rooms[chatId]!.people.find(
      (one) => one.memberId === MEMBERS.maya,
    )!;
    const text = `@${maya.name} come`;
    const say = async () => {
      theirs.send(chatId, text, {
        mentions: mentionsFor(theirs.state, chatId, text),
      });
      await settle();
      const item = theirs.state.rooms[chatId]!.items.at(-1)!;
      if (item.kind !== "message") throw new Error("Not a message");
      expect(item.mentions).toHaveLength(1);
      return item;
    };
    const change = async (
      item: Awaited<ReturnType<typeof say>>,
      to: string,
    ) => {
      changingOf(theirs).startEditing(item);
      changingOf(theirs).setEdited(chatId, to);
      void changingOf(theirs).saveEdited(chatId);
      await settle();
    };

    const edited = await say();
    await change(edited, `${text} today`);
    expect(dropped).toEqual([]);
    await change(edited, "Never mind");
    expect(dropped).toEqual([edited.id]);
    const deleted = await say();
    void changingOf(theirs).remove(deleted);
    await settle();
    expect(dropped).toEqual([edited.id, deleted.id]);
  });

  it("is the first one until it's read, and one an edit adds is only marked", async () => {
    const service = createStandIn();
    const begin = async (memberId: string) => {
      const model = createModel();
      model.start(service.connect(memberId), memberId);
      await settle();
      return model;
    };
    const mine = await begin(MEMBERS.maya);
    const theirs = await begin(MEMBERS.hannah);
    const chatId = CHATS.formal;
    theirs.open(chatId);
    await settle();
    const me = theirs.state.rooms[chatId]!.people.find(
      (one) => one.memberId === MEMBERS.maya,
    )!;
    const text = `@${me.name} come`;
    const mentions = [
      { memberId: me.memberId, start: 0, length: me.name.length + 1 },
    ];
    const you = () => {
      const { mentionedBy, mentionedIn } = mine.state.chats[chatId]!.you;
      return { mentionedBy, mentionedIn };
    };
    const last = () => {
      const item = theirs.state.rooms[chatId]!.items.at(-1)!;
      if (item.kind !== "message") throw new Error("Not a message");
      return item;
    };

    theirs.send(chatId, "Come");
    await settle();
    changingOf(theirs).startEditing(last());
    changingOf(theirs).setEdited(chatId, text);
    void changingOf(theirs).saveEdited(chatId);
    await settle();
    expect(last()).toMatchObject({ text, mentions });
    expect(you().mentionedBy).toBeNull();

    theirs.send(chatId, text, { mentions });
    await settle();
    const first = last().id;
    const said = { mentionedBy: MEMBERS.hannah, mentionedIn: first };
    expect(you()).toEqual(said);
    theirs.send(chatId, text, { mentions });
    await settle();
    expect(you()).toEqual(said);
    // The service says the same to a tab that asks.
    expect((await begin(MEMBERS.maya)).state.chats[chatId]!.you).toMatchObject(
      said,
    );

    mine.open(chatId);
    await settle();
    mine.read(chatId, last().id);
    await settle();
    expect(you()).toEqual({ mentionedBy: null, mentionedIn: null });
  });
});

it("keeps who was picked with a draft that's brought back", () => {
  const chatId = CHATS.formal;
  const twins = ["one", "two"].map((memberId) => ({
    ...named("Alex Kim", memberId),
    isAdmin: false,
    gone: null,
  }));
  const found = (model: ReturnType<typeof createModel>, text: string) =>
    mentionsIn(text, twins, model.state.picked[chatId])[0]?.memberId;
  let kept: Typed = { drafts: {}, unsent: [] };
  const opened = () => {
    const model = createModel();
    model.keepTyped({
      read: () => kept,
      keep: (typed) => void (kept = structuredClone(typed)),
    });
    return model;
  };
  const before = opened();
  before.pick(chatId, twins[1]!);
  before.pick(chatId, { ...twins[0]!, name: "Nobody Here" });
  before.setDraft(chatId, "Ask @Alex Kim ");
  before.stop();

  const after = opened();
  expect(found(after, "Ask @Alex Kim ")).toBe("two");
  // And its list doesn't open again.
  expect(pickedPlaces(after.state, chatId)).toEqual([
    { from: 4, words: "@Alex Kim" },
  ]);
  expect(JSON.stringify(kept)).not.toContain("Nobody Here");
  after.setDraft(chatId, "");
  expect(kept).toEqual({ drafts: {}, unsent: [] });
});
