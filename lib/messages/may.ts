// Who may do what in a chat, in one place. The messages service asks on every
// action, HQ asks for the edits it saves itself, and the screens ask to decide
// what to offer.

import type { Refusal } from "./contract.ts";
import {
  LIMITS,
  THINGS,
  type ChapterSettings,
  type ChatKind,
  type ChatPerson,
  type Thing,
} from "./shapes.ts";

/** What has to be known about someone to say what they may do. */
export type MayPerson = {
  /** Whether they're in the chat now. */
  inChat: boolean;
  /** A group admin; in an event's chat, its organiser or a chair. */
  isAdmin: boolean;
  /** False while their sending is turned off. */
  maySend: boolean;
  /** What a chapter chat's settings let them do. */
  lets: readonly Thing[];
};

export type MayChat = {
  kind: ChatKind;
  /** How many people are in it now. */
  size: number;
  /** Set while it can only be read. */
  readOnly: object | null;
  /** False when a one-to-one's other person can't get messages. */
  takesMessages: boolean;
};

/**
 * Whether someone with these periods in a chat may read what was sent at this
 * moment. The moment a period ends isn't part of it: the line saying they were
 * taken out has that very time, and it's for the people still there.
 */
export function mayRead(
  periods: ChatPerson["periods"],
  sentAt: number,
): boolean {
  return periods.some(
    ({ from, until }) => sentAt >= from && (until === null || sentAt < until),
  );
}

/**
 * When someone with these periods last went out of a chat, or null while
 * they're in it. They see each message as it was worded then.
 */
export function outSince(periods: ChatPerson["periods"]): number | null {
  const ends = periods.map(({ until }) => until ?? Infinity);
  const last = Math.max(0, ...ends);
  return last === Infinity ? null : last;
}

/** Whether this person may do this thing in this chat now. */
export function may(person: MayPerson, chat: MayChat, thing: Thing): boolean {
  if (!person.inChat || !person.maySend) return false;
  if (chat.readOnly !== null || !chat.takesMessages) return false;

  const smallOrAdmin = chat.size <= LIMITS.smallGroup || person.isAdmin;
  switch (chat.kind) {
    case "direct":
      return thing !== "remove" && thing !== "edit";
    case "group":
      if (thing === "remove") return false;
      return thing === "pin" || thing === "edit" ? smallOrAdmin : true;
    case "event":
      if (thing === "remove" || thing === "edit") return false;
      return thing === "pin" ? smallOrAdmin : true;
    case "chapter":
      // Every choice a setting has includes the group admins.
      return person.isAdmin || person.lets.includes(thing);
  }
}

/** Why `may` says no, or null when it says yes. */
export function whyNot(
  person: MayPerson,
  chat: MayChat,
  thing: Thing,
): Refusal | null {
  if (may(person, chat, thing)) return null;
  if (!person.inChat) return "not-allowed";
  if (!person.maySend) return "sending-off";
  if (chat.readOnly !== null) return "read-only";
  return chat.takesMessages ? "not-allowed" : "cant-get-messages";
}

/** The parts of a message that take more than writing. */
export type Holds = {
  files?: readonly unknown[];
  event?: unknown;
  poll?: unknown;
};

/**
 * Whether this person may send this message. Every message needs "write", and
 * one with a photo, a file, an event or a poll needs "add" too.
 */
export function mayPost(
  person: MayPerson,
  chat: MayChat,
  message: Holds,
): boolean {
  const adds =
    (message.files?.length ?? 0) > 0 ||
    message.event != null ||
    message.poll != null;
  return may(person, chat, "write") && (!adds || may(person, chat, "add"));
}

/** A new chapter chat's settings. */
export const CHAPTER_START: ChapterSettings = {
  write: "everyone",
  react: "everyone",
  add: "everyone",
  pin: "admins",
  remove: "admins",
  edit: "admins",
};

/**
 * What a chapter chat's settings let one person in it do, for its state.
 * `reached` says whether the groups, positions and account types chosen for a
 * setting that's "some" reach them.
 */
export function letsFrom(
  settings: ChapterSettings,
  isAdmin: boolean,
  reached: (thing: Thing) => boolean,
): Thing[] {
  return THINGS.filter(
    (thing) =>
      isAdmin ||
      settings[thing] === "everyone" ||
      (settings[thing] === "some" && reached(thing)),
  );
}
