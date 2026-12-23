// Made-up members and chats for the stand-in service, one of each kind a screen
// has to show. Times count back from the moment it's made.

import type {
  CallBody,
  ChatPerson,
  ChatState,
  MemberState,
} from "./contract.ts";
import { CHAPTER_START, letsFrom } from "./may.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The same made-up id for the same number, every time. */
export const madeUpId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const NAMES = [
  "Maya Chen",
  "Jordan Lee",
  "Priya Raman",
  "Hannah Park",
  "Noah Williams",
  "Grace Liu",
  "Aisha Mohammed",
  "Diego Flores",
  "Ryan Cooper",
  "Ben Ortiz",
] as const;

/** The made-up members by first name, `maya` being the one to look as. */
export const MEMBERS = {
  maya: madeUpId(1),
  jordan: madeUpId(2),
  priya: madeUpId(3),
  hannah: madeUpId(4),
  noah: madeUpId(5),
  grace: madeUpId(6),
  aisha: madeUpId(7),
  diego: madeUpId(8),
  ryan: madeUpId(9),
  ben: madeUpId(10),
} as const;

export const CHATS = {
  /** One to one, with several pages of messages. */
  jordan: madeUpId(101),
  /** A small group, with gray lines. Maya was added after it began. */
  formal: madeUpId(102),
  /** The whole chapter's: 30 people, and only group admins write. */
  chapter: madeUpId(103),
  /** An event's. */
  beach: madeUpId(104),
  /** A chapter chat that was deleted and can still be read. */
  committee: madeUpId(105),
  /** One to one with someone who left the chapter. */
  ben: madeUpId(106),
  /** A group Maya was removed from. */
  carpool: madeUpId(107),
  /** One Maya isn't in. */
  others: madeUpId(108),
} as const;

export type MadeUp = {
  members: { id: string; state: MemberState }[];
  chats: ({ id: string } & CallBody<"chat">)[];
  messages: { chatId: string; from: string; at: number; text: string }[];
};

export function madeUp(now: number): MadeUp {
  const began = now - 60 * DAY;
  const nameOf = (n: number) => NAMES[n - 1] ?? `Member ${n}`;

  const person = (
    memberId: string,
    more: Partial<ChatPerson> = {},
  ): ChatPerson => ({
    memberId,
    name: nameOf(Number(memberId.slice(-12))),
    isAdmin: false,
    inChat: true,
    leftHow: null,
    gone: null,
    periods: [{ from: began, until: null }],
    lets: [],
    ...more,
  });
  const chat = (
    more: Pick<ChatState, "kind" | "people"> & Partial<ChatState>,
  ): ChatState => ({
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

  const { maya, jordan, priya, hannah, noah, grace, aisha, diego, ryan, ben } =
    MEMBERS;
  const settings = { ...CHAPTER_START, write: "admins" } as const;
  const chapterPerson = (n: number) => {
    const isAdmin = n === 4;
    return person(madeUpId(n), {
      isAdmin,
      lets: letsFrom(settings, isAdmin, () => false),
    });
  };

  return {
    members: Array.from({ length: 30 }, (_, i) => ({
      id: madeUpId(i + 1),
      state: {
        version: 1,
        name: nameOf(i + 1),
        mayUse: madeUpId(i + 1) !== ben,
        maySend: true,
        showSeen: true,
        showOnline: true,
        blocked: [],
        devices: [],
        push: true,
      },
    })),
    chats: [
      {
        id: CHATS.jordan,
        state: chat({ kind: "direct", people: [person(maya), person(jordan)] }),
        lines: [],
      },
      {
        id: CHATS.formal,
        state: chat({
          kind: "group",
          name: "Spring formal",
          description: "Tickets, tables and rides",
          people: [
            person(hannah, { isAdmin: true }),
            person(priya),
            person(noah),
            person(aisha),
            person(maya, { periods: [{ from: now - 2 * DAY, until: null }] }),
          ],
        }),
        lines: [
          {
            key: "formal:named",
            at: now - 3 * DAY,
            byMemberId: hannah,
            what: "named",
            value: "Spring formal",
          },
          {
            key: "formal:added",
            at: now - 2 * DAY,
            byMemberId: hannah,
            what: "added",
            memberIds: [maya],
          },
        ],
      },
      {
        id: CHATS.chapter,
        state: chat({
          kind: "chapter",
          name: "Whole chapter",
          everyone: true,
          settings,
          people: Array.from({ length: 30 }, (_, i) => chapterPerson(i + 1)),
        }),
        lines: [],
      },
      {
        id: CHATS.beach,
        state: chat({
          kind: "event",
          name: "Beach cleanup",
          event: { kind: "event", id: madeUpId(201) },
          people: [
            person(noah, { isAdmin: true }),
            person(maya),
            person(diego),
          ],
        }),
        lines: [
          {
            key: "beach:time",
            at: now - 5 * 60 * MINUTE,
            byMemberId: noah,
            what: "event",
            value: "time",
          },
        ],
      },
      {
        id: CHATS.committee,
        state: chat({
          kind: "chapter",
          name: "Service Committee",
          settings: CHAPTER_START,
          readOnly: { until: now + 29 * DAY, why: "deleted" },
          people: [
            person(maya, {
              isAdmin: true,
              lets: letsFrom(CHAPTER_START, true, () => false),
            }),
            person(grace, {
              lets: letsFrom(CHAPTER_START, false, () => false),
            }),
          ],
        }),
        lines: [],
      },
      {
        id: CHATS.ben,
        state: chat({
          kind: "direct",
          takesMessages: false,
          people: [
            person(maya),
            person(ben, {
              inChat: false,
              leftHow: "removed",
              gone: "left-chapter",
              periods: [{ from: began, until: now - 10 * DAY }],
            }),
          ],
        }),
        lines: [],
      },
      {
        id: CHATS.carpool,
        state: chat({
          kind: "group",
          name: "Saturday carpool",
          people: [
            person(ryan, { isAdmin: true }),
            person(grace),
            person(maya, {
              inChat: false,
              leftHow: "removed",
              periods: [{ from: began, until: now - 4 * DAY }],
            }),
          ],
        }),
        lines: [
          {
            key: "carpool:removed",
            at: now - 4 * DAY,
            byMemberId: ryan,
            what: "removed",
            memberIds: [maya],
          },
        ],
      },
      {
        id: CHATS.others,
        state: chat({
          kind: "group",
          name: "Surprise party",
          people: [
            person(jordan, { isAdmin: true }),
            person(priya),
            person(grace),
          ],
        }),
        lines: [],
      },
    ],
    messages: [
      ...Array.from({ length: 120 }, (_, i) => ({
        chatId: CHATS.jordan,
        from: i % 3 === 0 ? maya : jordan,
        at: now - (120 - i) * 20 * MINUTE,
        text:
          i === 119
            ? "Yep, bringing the good camera."
            : `Message ${i + 1} about Saturday`,
      })),
      {
        chatId: CHATS.formal,
        from: hannah,
        at: now - 3 * DAY + MINUTE,
        text: "Before anyone else was here",
      },
      {
        chatId: CHATS.formal,
        from: priya,
        at: now - DAY,
        text: "I can pick up the tickets",
      },
      {
        chatId: CHATS.formal,
        from: noah,
        at: now - 30 * MINUTE,
        text: "Thanks! I'll sort out the tables",
      },
      {
        chatId: CHATS.chapter,
        from: hannah,
        at: now - 2 * DAY,
        text: "Dues are open.\nAsk me if anything looks wrong.",
      },
      {
        chatId: CHATS.beach,
        from: noah,
        at: now - 4 * 60 * MINUTE,
        text: "We meet at the north lot",
      },
      {
        chatId: CHATS.committee,
        from: grace,
        at: now - 9 * DAY,
        text: "Thanks for a good term",
      },
      {
        chatId: CHATS.ben,
        from: ben,
        at: now - 20 * DAY,
        text: "Good luck with everything",
      },
      {
        chatId: CHATS.carpool,
        from: ryan,
        at: now - 6 * DAY,
        text: "Leaving at 8:00 AM",
      },
      {
        chatId: CHATS.carpool,
        from: ryan,
        at: now - 3 * DAY,
        text: "After Maya was removed",
      },
      {
        chatId: CHATS.others,
        from: jordan,
        at: now - DAY,
        text: "Don't tell Maya",
      },
    ],
  };
}
