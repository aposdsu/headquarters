import { describe, expect, it } from "vitest";
import {
  CHAPTER_START,
  letsFrom,
  may,
  mayPost,
  mayRead,
  whyNot,
  type MayChat,
  type MayPerson,
} from "@/lib/messages/may";
import {
  THINGS,
  type ChapterSettings,
  type Thing,
} from "@/lib/messages/shapes";

// Who may do what, written out as the table it is. Each row says what everyone
// in the chat may do, and what a group admin may do.
const ALL = [...THINGS];
const table: {
  name: string;
  kind: MayChat["kind"];
  sizes: number[];
  everyone: Thing[];
  admins: Thing[];
}[] = [
  {
    name: "one to one",
    kind: "direct",
    sizes: [2],
    everyone: ["write", "react", "add", "pin"],
    admins: ["write", "react", "add", "pin"],
  },
  {
    name: "a group of up to 20",
    kind: "group",
    sizes: [1, 2, 3, 19, 20],
    everyone: ["write", "react", "add", "pin", "edit"],
    admins: ["write", "react", "add", "pin", "edit"],
  },
  {
    name: "a group of more than 20",
    kind: "group",
    sizes: [21, 22, 500],
    everyone: ["write", "react", "add"],
    admins: ["write", "react", "add", "pin", "edit"],
  },
  {
    name: "an event's chat of up to 20",
    kind: "event",
    sizes: [1, 2, 20],
    everyone: ["write", "react", "add", "pin"],
    admins: ["write", "react", "add", "pin"],
  },
  {
    name: "an event's chat of more than 20",
    kind: "event",
    sizes: [21, 500],
    everyone: ["write", "react", "add"],
    admins: ["write", "react", "add", "pin"],
  },
];

const chat = (more: Partial<MayChat> = {}): MayChat => ({
  kind: "group",
  size: 5,
  readOnly: null,
  takesMessages: true,
  ...more,
});
const person = (more: Partial<MayPerson> = {}): MayPerson => ({
  inChat: true,
  isAdmin: false,
  maySend: true,
  lets: [],
  ...more,
});
const allowed = (who: MayPerson, where: MayChat) =>
  ALL.filter((thing) => may(who, where, thing));

/** Every mix of a chapter chat's six settings. */
const everySetting = THINGS.reduce<Partial<ChapterSettings>[]>(
  (mixes, thing) =>
    mixes.flatMap((mix) =>
      (["everyone", "admins", "some"] as const).map((who) => ({
        ...mix,
        [thing]: who,
      })),
    ),
  [{}],
) as ChapterSettings[];

/** A chat of every kind and size. */
const everyChat: MayChat[] = [
  ...table.flatMap(({ kind, sizes }) =>
    sizes.map((size) => chat({ kind, size })),
  ),
  ...[1, 20, 21, 500].map((size) => chat({ kind: "chapter", size })),
];

describe("What each kind of chat allows", () => {
  it.each(table.flatMap((row) => row.sizes.map((size) => ({ ...row, size }))))(
    "$name, with $size in it",
    ({ kind, size, everyone, admins }) => {
      const where = chat({ kind, size });
      expect(allowed(person(), where)).toEqual(everyone);
      expect(allowed(person({ isAdmin: true }), where)).toEqual(admins);
    },
  );

  it("lets a chapter chat's settings speak for no other kind", () => {
    for (const where of everyChat.filter((c) => c.kind !== "chapter"))
      expect(allowed(person({ lets: ALL }), where)).toEqual(
        allowed(person(), where),
      );
  });
});

describe("A chapter chat's settings", () => {
  it("starts with everyone writing, reacting and adding, and group admins the rest", () => {
    const lets = letsFrom(CHAPTER_START, false, () => false);
    for (const size of [2, 20, 21, 500]) {
      const where = chat({ kind: "chapter", size });
      expect(allowed(person({ lets }), where)).toEqual([
        "write",
        "react",
        "add",
      ]);
      expect(allowed(person({ isAdmin: true }), where)).toEqual(ALL);
    }
  });

  it("gives each person exactly what each setting says, for every mix of settings", () => {
    expect(everySetting).toHaveLength(3 ** 6);
    const where = chat({ kind: "chapter", size: 100 });
    for (const settings of everySetting) {
      const can = (isAdmin: boolean, reached: boolean) =>
        allowed(
          person({ isAdmin, lets: letsFrom(settings, isAdmin, () => reached) }),
          where,
        );
      expect(can(true, false)).toEqual(ALL);
      expect(can(true, true)).toEqual(ALL);
      expect(can(false, false)).toEqual(
        ALL.filter((thing) => settings[thing] === "everyone"),
      );
      expect(can(false, true)).toEqual(
        ALL.filter((thing) => settings[thing] !== "admins"),
      );
    }
  });

  it("asks who's reached one thing at a time", () => {
    const settings: ChapterSettings = {
      ...CHAPTER_START,
      write: "some",
      pin: "some",
    };
    const lets = letsFrom(settings, false, (thing) => thing === "pin");
    expect(allowed(person({ lets }), chat({ kind: "chapter" }))).toEqual([
      "react",
      "add",
      "pin",
    ]);
  });
});

describe("When the answer is no to all six, group admins included", () => {
  const strongest = person({ isAdmin: true, lets: ALL });

  it.each<[string, Partial<MayPerson>, Partial<MayChat>]>([
    ["they aren't in the chat any more", { inChat: false }, {}],
    ["their sending is turned off", { maySend: false }, {}],
    ["the chat can only be read", {}, { readOnly: { until: 1 } }],
    ["the other person can't get messages", {}, { takesMessages: false }],
  ])("%s", (_, who, where) => {
    for (const one of everyChat)
      for (const anyone of [strongest, person()])
        expect(allowed({ ...anyone, ...who }, { ...one, ...where })).toEqual(
          [],
        );
  });
});

describe("What someone may read", () => {
  const twice = [
    { from: 100, until: 200 },
    { from: 300, until: null },
  ];

  it.each<[number, boolean]>([
    [99, false],
    [100, true],
    [199, true],
    [200, false],
    [299, false],
    [300, true],
    [1_000_000, true],
  ])(
    "at %i is %s, for someone who left at 200 and came back at 300",
    (at, yes) => {
      expect(mayRead(twice, at)).toBe(yes);
    },
  );

  it("is nothing without a period, or in one that ended as it began", () => {
    expect(mayRead([], 100)).toBe(false);
    expect(mayRead([{ from: 100, until: 100 }], 100)).toBe(false);
  });
});

describe("What a message holds", () => {
  const where = chat({ kind: "chapter" });
  const writes = person({ lets: ["write"] });
  const adds = person({ lets: ["add"] });
  const both = person({ lets: ["write", "add"] });

  it("needs only write for words", () => {
    expect(mayPost(writes, where, {})).toBe(true);
    expect(mayPost(writes, where, { files: [] })).toBe(true);
    expect(mayPost(adds, where, {})).toBe(false);
  });

  it.each([
    ["a photo or a file", { files: ["one"] }],
    ["an event", { event: "one" }],
    ["a poll", { poll: { options: [] } }],
  ])("needs both write and add for %s", (_, message) => {
    expect(mayPost(writes, where, message)).toBe(false);
    expect(mayPost(adds, where, message)).toBe(false);
    expect(mayPost(both, where, message)).toBe(true);
  });
});

describe("Why not", () => {
  it.each<[Partial<MayPerson>, Partial<MayChat>, string]>([
    [{ maySend: false }, {}, "sending-off"],
    [{}, { readOnly: {} }, "read-only"],
    [{}, { takesMessages: false }, "cant-get-messages"],
    [{ inChat: false }, { readOnly: {} }, "not-allowed"],
    [{}, { kind: "chapter" }, "not-allowed"],
  ])("%o in %o is %s", (who, where, why) => {
    expect(whyNot(person(who), chat(where), "write")).toBe(why);
  });

  it("gives a reason exactly when `may` says no", () => {
    for (const where of everyChat)
      for (const thing of ALL)
        for (const isAdmin of [true, false]) {
          const who = person({ isAdmin });
          expect(whyNot(who, where, thing) === null).toBe(
            may(who, where, thing),
          );
        }
  });
});
