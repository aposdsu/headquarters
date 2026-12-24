import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  matching,
  mentionsIn,
  typingAt,
} from "@/app/(app)/(shell)/messages/mentioning/model";
import { changingOf } from "@/app/(app)/(shell)/messages/changing/model";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import { pieces } from "@/app/(app)/(shell)/messages/words";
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

describe("the mentions in some words", () => {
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
