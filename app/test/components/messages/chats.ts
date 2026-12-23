import { TZDate } from "@date-fns/tz";
import { startOfDay, subDays } from "date-fns";
import type { ChatPerson, ChatState } from "@/lib/messages/shapes";
import type { MadeUp } from "@/lib/messages/stand-in-chats";
import type { Person } from "@/app/(app)/(shell)/messages/service";
import { madeUpPerson } from "@/app/(app)/(shell)/messages/stand-in-service";

// The made-up people and chats of the test-only Messages page. Alex Kim is the
// one looking.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const idOf = (n: number) =>
  `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

const WHO = {
  ak: ["Alex Kim", "Secretary"],
  jl: ["Jordan Lee", "Historian"],
  hp: ["Hannah Park", "VP Fellowship"],
  mc: ["Maya Chen", "Treasurer"],
  gl: ["Grace Liu", "Active"],
  nw: ["Noah Williams", "Active"],
  pr: ["Priya Raman", "VP Service"],
  en: ["Ethan Nguyen", "Active"],
  am: ["Aisha Mohammed", "VP Leadership"],
  bc: ["Ben Carter", "Alum"],
  df: ["Diego Flores", "VP Membership"],
  gp: ["Grace Patel", "Active"],
} as const;
type Key = keyof typeof WHO;
const KEYS = Object.keys(WHO) as Key[];

/** Members with nothing but an old chat, so the list has more than a page. */
const QUIET = Array.from({ length: 34 }, (_, i) => ({
  id: idOf(500 + i),
  name: `Member ${String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))}`,
}));

const person = (key: Key) =>
  madeUpPerson(idOf(KEYS.indexOf(key) + 1), WHO[key][0], WHO[key][1]);
export const PEOPLE: Record<Key, Person> = Object.fromEntries(
  KEYS.map((key) => [key, person(key)]),
) as Record<Key, Person>;
export const EVERYONE: Person[] = [
  ...Object.values(PEOPLE),
  ...QUIET.map(({ id, name }) => madeUpPerson(id, name, "Active")),
];

const CHAT_KEYS = [
  "beach",
  "jl",
  "formal",
  "pr",
  "chapter",
  "trio",
  "mc",
  "am",
  "df",
  "bc",
  "long",
] as const;
export type ChatKey = (typeof CHAT_KEYS)[number];
export const CHAT_IDS = Object.fromEntries(
  CHAT_KEYS.map((key, i) => [key, idOf(101 + i)]),
) as Record<ChatKey, string>;

const FOLDED = Array.from(
  { length: 12 },
  () =>
    "Here is everything for the weekend, so nobody has to ask twice: we leave from the library, we bring lunch, and we are back before dark.",
).join(" ");

export function madeUpChats(
  now: number,
  timeZone: string,
): MadeUp & {
  muted: string[];
  /** Written once everything else has been read, so they're new. */
  fresh: MadeUp["messages"];
} {
  const midnight = startOfDay(new TZDate(now, timeZone));
  // Just after midnight there's little of today, so today's times close up.
  const room = Math.min(1, (now - midnight.getTime()) / (9 * HOUR));
  const today = (minutesAgo: number) =>
    Math.round(now - minutesAgo * MINUTE * room);
  const on = (daysAgo: number, hour: number, minute = 0) =>
    subDays(midnight, daysAgo).getTime() + (hour * 60 + minute) * MINUTE;
  const began = on(300, 9);

  const member = (id: string, name: string, more?: Partial<ChatPerson>) => ({
    memberId: id,
    name,
    isAdmin: false,
    inChat: true,
    leftHow: null,
    gone: null,
    periods: [{ from: began, until: null }],
    lets: [],
    ...more,
  });
  const members = (keys: readonly Key[], admins: readonly Key[] = []) =>
    keys.map((key) =>
      member(PEOPLE[key].id, PEOPLE[key].name, {
        isAdmin: admins.includes(key),
      }),
    );
  const chat = (
    more: Partial<ChatState> & Pick<ChatState, "kind" | "people">,
  ) => ({
    version: 1,
    name: null,
    description: null,
    photo: null,
    takesMessages: true,
    everyone: false,
    event: null,
    settings: null,
    readOnly: null,
    ...more,
  });

  const chats: MadeUp["chats"] = [];
  const messages: MadeUp["messages"] = [];
  const add = (
    key: ChatKey,
    state: ChatState,
    said: readonly (readonly [Key, string, number])[],
    lines: MadeUp["chats"][number]["lines"] = [],
  ) => {
    chats.push({ id: CHAT_IDS[key], state, lines });
    for (const [from, text, at] of said)
      messages.push({ chatId: CHAT_IDS[key], from: PEOPLE[from].id, text, at });
  };
  const direct = (key: Key) =>
    chat({ kind: "direct", people: members(["ak", key]) });
  const others = QUIET.slice(0, 6).map(({ id, name }) => member(id, name));

  add(
    "beach",
    chat({
      kind: "event",
      name: "Beach cleanup at Mission Bay",
      event: { kind: "event", id: idOf(201) },
      people: [
        ...members(
          ["nw", "jl", "pr", "gl", "mc", "hp", "en", "am", "ak"],
          ["nw"],
        ),
        ...others,
      ],
    }),
    [
      [
        "nw",
        "Meet at 2700 N Mission Bay Dr at 1:45. Park on the east side.",
        today(52),
      ],
      ["jl", "I have the grabbers from last time.", today(41)],
      ["pr", "Can someone bring the gloves?", today(24)],
      ["ak", "Yes, two boxes.", today(21)],
      ["nw", "This one still needs people too.", today(17)],
      ["nw", "🎉🙌", today(16)],
      ["gl", "Where should we eat after?", today(4)],
    ],
  );
  add("jl", direct("jl"), [
    ["ak", "Are you taking photos on Thursday?", on(3, 16, 2)],
    ["jl", "Yep, bringing the good camera.", on(3, 16, 10)],
    ["ak", "Do we have enough drivers?", today(80)],
    ["ak", "I count three so far.", today(79)],
    ["jl", "Four with Noah, so everyone has a seat.", today(64)],
    ["jl", "Here's the parking map: sandiego.gov/mission-bay", today(63)],
  ]);
  add(
    "formal",
    chat({
      kind: "group",
      name: "Spring formal",
      description: "Venue, music and tickets for April 17.",
      people: members(["hp", "mc", "gl", "en", "am", "ak"], ["hp"]),
    }),
    [
      ["hp", "The venue needs a final count by Friday.", today(190)],
      ["hp", "Can someone chase the people who haven't answered?", today(189)],
      ["ak", "I can do that tonight.", today(175)],
      ["gl", "Thanks! There are 11 left.", today(107)],
      ["mc", "The deposit is paid.", today(105)],
    ],
    [
      {
        key: "formal:added",
        at: on(1, 12),
        byMemberId: PEOPLE.hp.id,
        what: "added",
        memberIds: [PEOPLE.am.id],
      },
    ],
  );
  add("pr", direct("pr"), [
    ["pr", "Can you send me the minutes from Sunday?", today(255)],
    ["ak", "Just posted them in Shared files.", today(237)],
  ]);
  const settings = {
    write: "everyone",
    react: "everyone",
    add: "everyone",
    pin: "admins",
    remove: "admins",
    edit: "admins",
  } as const;
  add(
    "chapter",
    chat({
      kind: "chapter",
      name: "Whole chapter",
      everyone: true,
      settings,
      people: EVERYONE.map(({ id, name }) =>
        member(id, name, { lets: ["write", "react", "add"] }),
      ),
    }),
    [
      [
        "hp",
        "Dinner after the meeting on Sunday, everyone's welcome.",
        today(336),
      ],
      ["nw", "I can drive four people.", today(331)],
      ["gl", "Save me a seat!", today(319)],
      ["gp", "Me too!", today(316)],
      [
        "pr",
        "Can someone help get the word out about the food bank?",
        today(311),
      ],
    ],
  );
  add(
    "trio",
    chat({ kind: "group", people: members(["nw", "gl", "hp", "ak"], ["ak"]) }),
    [
      ["nw", "Carpool leaves from the library at 7:30.", on(1, 18, 40)],
      ["ak", "See you there", on(1, 18, 52)],
    ],
  );
  add("mc", direct("mc"), [
    ["mc", "Your reimbursement went out today.", on(3, 15, 15)],
  ]);
  add("am", direct("am"), [
    ["am", "That workshop was so good.", on(4, 20, 12)],
  ]);
  add("df", direct("df"), [
    ["ak", "Agenda is ready for you to look at.", on(9, 9, 12)],
    ["df", "Looks good to me.", on(9, 9, 40)],
  ]);
  add("bc", direct("bc"), [
    [
      "bc",
      "Good luck with rush! Happy to help with interviews, call me at (619) 555-0142.",
      on(15, 17, 21),
    ],
  ]);

  // Several pages: what's special about it is at its top.
  add(
    "long",
    chat({
      kind: "group",
      name: "Road trip planning",
      people: members(["jl", "nw", "gl", "ak"], ["jl"]),
    }),
    [
      ["jl", FOLDED, on(24, 9)],
      [
        "nw",
        "<b>not bold</b>\nMap: https://www.sandiego.gov/mission-bay?tab=map, questions to trips@example.edu\nor call (619) 555-0188.",
        on(24, 9, 20),
      ],
      ...Array.from(
        { length: 128 },
        (_, i) =>
          [
            (["jl", "ak", "gl", "nw"] as const)[Math.floor(i / 2) % 4]!,
            `Stop ${i + 1}: ${i % 3 === 0 ? "coffee, then back on the road before it gets busy" : "sounds good"}`,
            on(23 - Math.floor(i / 16), 10, (i % 16) * 7),
          ] as const,
      ),
    ],
  );

  QUIET.forEach(({ id, name }, i) => {
    const chatId = idOf(700 + i);
    chats.push({
      id: chatId,
      state: chat({
        kind: "direct",
        people: [...members(["ak"]), member(id, name)],
      }),
      lines: [],
    });
    messages.push({
      chatId,
      from: id,
      text: "Thanks for the help!",
      at: on(30 + i, 12),
    });
  });

  /** Takes a chat's newest messages out, to be written later. */
  const takeNewest = (key: ChatKey, count: number) => {
    const theirs = messages.filter((m) => m.chatId === CHAT_IDS[key]);
    const newest = theirs.slice(-count);
    for (const one of newest) messages.splice(messages.indexOf(one), 1);
    return newest;
  };
  const fresh = [
    ...takeNewest("beach", 3),
    ...takeNewest("jl", 2),
    ...takeNewest("chapter", 1),
  ];

  return {
    chats,
    messages,
    fresh,
    members: EVERYONE.map(({ id, name }) => ({
      id,
      state: {
        version: 1,
        name,
        mayUse: true,
        maySend: true,
        showSeen: true,
        showOnline: true,
        blocked: [],
        devices: [],
        push: true,
      },
    })),
    muted: [CHAT_IDS.mc],
  };
}
