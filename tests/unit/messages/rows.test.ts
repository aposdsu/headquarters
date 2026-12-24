import { describe, expect, it } from "vitest";
import { closedSays, problemWith } from "@/app/(app)/(shell)/messages/closed";
import { readUpTo, rowsOf } from "@/app/(app)/(shell)/messages/rows";
import { lineSays } from "@/app/(app)/(shell)/messages/words";
import type { ChatItem, ChatView } from "@/lib/messages/shapes";

const ZONE = "America/Los_Angeles";
const START = new Date("2027-03-16T20:00:00Z").getTime();
const MINUTE = 60_000;

const said = (id: string, from: string, minutes: number) =>
  ({
    kind: "message",
    id,
    from,
    at: START + minutes * MINUTE,
    text: id,
  }) as ChatItem;

const draw = (items: ChatItem[], newFrom: string | null = null) =>
  rowsOf(items, [], { me: "me", newFrom, timeZone: ZONE }).map((row) =>
    row.kind === "said"
      ? `${row.first ? "(" : ""}${row.key}${row.last ? ")" : ""}`
      : row.kind,
  );

describe("rows", () => {
  it("keeps one person's messages within 5 minutes together", () => {
    expect(
      draw([
        said("a", "jo", 0),
        said("b", "jo", 5),
        said("c", "jo", 11),
        said("d", "me", 12),
      ]),
    ).toEqual(["day", "(a", "b)", "(c)", "(d)"]);
  });

  it("says when after an hour, or on another day", () => {
    expect(draw([said("a", "jo", 0), said("b", "jo", 60)])).toEqual([
      "day",
      "(a)",
      "day",
      "(b)",
    ]);
    // 11:58 PM and 12:01 AM there.
    expect(
      draw([said("a", "jo", 658), said("b", "jo", 661)]).filter(
        (row) => row === "day",
      ),
    ).toHaveLength(2);
  });

  it("breaks a run at the New line and at a gray line", () => {
    const line = {
      kind: "line",
      id: "l",
      at: START + MINUTE,
      line: { what: "joined" },
    } as unknown as ChatItem;
    expect(draw([said("a", "jo", 0), said("b", "jo", 1)], "b")).toEqual([
      "day",
      "(a)",
      "new",
      "(b)",
    ]);
    expect(draw([said("a", "jo", 0), line, said("b", "jo", 2)])).toEqual([
      "day",
      "(a)",
      "line",
      "(b)",
    ]);
  });
});

describe("a box nobody can write in", () => {
  const chat = (change: Partial<ChatView>, you: object = {}) =>
    ({
      kind: "direct",
      size: 2,
      settings: null,
      readOnly: null,
      takesMessages: true,
      first: [{ name: "Ben Ortiz", gone: null }],
      ...change,
      you: { inChat: true, maySend: true, isAdmin: false, lets: [], ...you },
    }) as unknown as ChatView;
  const says = (one: ChatView) => closedSays(one, { is: "open" }, ZONE);

  it("is there while they can", () => expect(says(chat({}))).toBeNull());

  it.each([
    [chat({ takesMessages: false }), "Ben can't get messages right now."],
    [
      chat({
        takesMessages: false,
        first: [{ name: "Ben Ortiz", gone: "left-chapter" }] as never,
      }),
      "Ben is no longer in the chapter, so you can't message them. You can still read this chat.",
    ],
    [
      chat({ kind: "group" }, { inChat: false }),
      "You're no longer in this group. You can still read it.",
    ],
    [
      chat({}, { maySend: false }),
      "Sending messages is turned off for you. Talk to the executive board if you have questions.",
    ],
    [
      chat({ kind: "chapter", settings: { write: "admins" } as never }),
      "Only group admins can write here.",
    ],
    [
      chat(
        { kind: "chapter", settings: { write: "some" } as never },
        { lets: ["react"] },
      ),
      "Only some people can write here. You can still react and vote.",
    ],
    [
      chat({
        readOnly: {
          until: new Date("2027-04-14T19:00:00Z").getTime(),
          why: "deleted",
        },
      }),
      "This chat was deleted. You can read it until Apr 14.",
    ],
  ])("says why: %#", (one, words) => expect(says(one)).toBe(words));
});

describe("the line above the box", () => {
  it("counts what's too long, without the space around it", () => {
    expect(problemWith(` ${"a".repeat(2000)} `, undefined, ZONE)).toBeNull();
    expect(problemWith("a".repeat(2143), undefined, ZONE)).toEqual({
      words: "Messages can be up to 2,000 characters. This one is 2,143.",
      stops: true,
    });
  });
  it("says that a chat on screen is being restored", () =>
    expect(problemWith("Hi", { why: "closed" }, ZONE)).toEqual({
      words: "This chat is being restored. Try again in a little while.",
      stops: false,
    }));
  it("says when a day's limit ends", () => {
    const until = new Date("2027-03-17T00:00:00Z").getTime();
    expect(problemWith("Hi", { why: "day-limit", until }, ZONE)?.words).toBe(
      "You've reached today's limit for messages. You can send more after 5:00 PM.",
    );
  });
});

describe("gray lines", () => {
  const nameOf = (id: string) =>
    ({ me: "you", h: "Hannah Park", a: "Aisha Mohammed" })[id]!;
  const says = (line: object) =>
    lineSays({ key: "k", at: START, ...line } as never, nameOf);

  it.each([
    [
      { what: "added", byMemberId: "h", memberIds: ["a"] },
      "Hannah Park added Aisha Mohammed",
    ],
    [
      { what: "added", byMemberId: "h", memberIds: ["me"] },
      "Hannah Park added you",
    ],
    [
      { what: "named", byMemberId: "me", value: "Spring formal" },
      "You named the group Spring formal",
    ],
    [{ what: "left", memberIds: ["a"] }, "Aisha Mohammed left"],
    [
      { what: "event", byMemberId: "a", value: "cancelled" },
      "Aisha Mohammed cancelled the event",
    ],
    [{ what: "made-admin", memberIds: ["me"] }, "You are now a group admin"],
    [
      { what: "made-admin", byMemberId: "h", memberIds: ["a"] },
      "Hannah Park made Aisha Mohammed a group admin",
    ],
    [
      { what: "made-admin", byMemberId: "me", memberIds: ["h", "a"] },
      "You made Hannah Park and Aisha Mohammed group admins",
    ],
    [
      { what: "made-admin", memberIds: ["h", "a"] },
      "Hannah Park and Aisha Mohammed are now group admins",
    ],
    [
      { what: "stopped-admin", memberIds: ["a"] },
      "Aisha Mohammed is no longer a group admin",
    ],
    [
      { what: "stopped-admin", memberIds: ["h", "a"] },
      "Hannah Park and Aisha Mohammed are no longer group admins",
    ],
    [
      { what: "earlier-off", byMemberId: "h" },
      "Hannah Park stopped new people from seeing earlier messages",
    ],
  ])("%#", (line, words) => expect(says(line)).toBe(words));

  it.each([
    [
      { what: "named", byMemberId: "h", value: "Unkind words" },
      "The group's name was changed",
    ],
    [
      { what: "named", byMemberId: "h", value: null },
      "The group's name was removed",
    ],
    [{ what: "photographed", byMemberId: "h" }, "The photo was changed"],
    [{ what: "pinned", byMemberId: "h" }, "A message was pinned"],
    [
      { what: "added", byMemberId: "h", memberIds: ["a"] },
      "Aisha Mohammed was added",
    ],
    // Who's in the group is still said by name.
    [{ what: "left", byMemberId: "h", memberIds: ["h"] }, "Hannah Park left"],
    [
      { what: "added", byMemberId: "a", memberIds: ["h"] },
      "Aisha Mohammed added Hannah Park",
    ],
  ])("says neither who nor what a blocked person did, %#", (line, words) =>
    expect(
      lineSays(
        { key: "k", at: START, ...line } as never,
        nameOf,
        (id) => id === "h",
      ),
    ).toBe(words),
  );
});

it("says what a message holds while it's still being sent", () => {
  const event = "00000000-0000-4000-8000-000000000201";
  const unsent = {
    id: "u",
    chatId: "c",
    text: "",
    extras: { event },
    at: START,
    state: "sending",
  } as const;
  const [, row] = rowsOf([], [unsent], {
    me: "me",
    newFrom: null,
    timeZone: ZONE,
  });
  if (row?.kind !== "said") throw new Error("It isn't there.");
  expect(row.said.view.card).toEqual({ kind: "event", eventId: event });
  // Nothing can be done with it until the service has it.
  expect(row.said.message).toBeNull();
});

describe("marking as read", () => {
  const chat = (unread: number, markedUnread = false) =>
    ({ you: { unread, markedUnread }, last: { n: 90 } }) as ChatView;

  it("starts after all of a chat with nothing new, and stays there", () => {
    expect(readUpTo(chat(0), 0)).toBe(90);
    expect(readUpTo(chat(0), 95)).toBe(95);
  });

  it("starts at the beginning of one with something new", () => {
    expect(readUpTo(chat(2), 0)).toBe(0);
    expect(readUpTo(chat(0, true), 0)).toBe(0);
    expect(readUpTo(undefined, 0)).toBe(0);
  });
});
