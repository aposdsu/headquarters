import type { PushSetup } from "@/server/notifications/push-setup";
import type { Gone } from "@/lib/messages/client";
import type { Connection } from "@/lib/messages/contract";
import type { Reason } from "@/lib/messages/report-reasons";
import type { Typed } from "@/lib/messages/drafts";
import type { ChapterChats } from "./chapter/hq";

// What the Messages screens need from HQ and the messages service. The live one
// and the made-up one are both one of these.

/** A member who has Messages, as HQ lists them. */
export type Person = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  /** Their positions this term, or their account type when they hold none. */
  detail: string | null;
};

export type Started =
  | { ok: true; chatId: string; existing: boolean }
  /** `words` say why, when it's something the member can act on. */
  | { ok: false; words: string | null };

export type ReportInput = {
  /** Made once for each dialog, so sending it twice makes one report. */
  id: string;
  chatId: string;
  /** Null for a report about the group itself. */
  messageId: string | null;
  reason: Reason;
  note: string;
  /** The edit time the screen showed for each message it showed, so the report holds that wording. */
  seenEdits?: Record<string, number | null>;
};

/** What a change to a group answers. `words` say why not, when it's something the member can act on. */
export type Changed =
  | { ok: true }
  | {
      ok: false;
      words: string | null;
      /** No answer came, so it may be the connection. */
      unanswered?: boolean;
    };

export type MessagesService = {
  /** The member looking. */
  me: string;
  connect: (told?: {
    /** Their session ended. What's on screen may stay until they sign in. */
    signedOut: () => void;
    /** They signed out, or someone else is signed in: nothing of theirs may stay. */
    gone: (why: Gone) => void;
  }) => Connection;
  /** What they typed and didn't send, kept from page to page in this tab. */
  typed?: { read: () => Typed; keep: (typed: Typed) => void };
  people: () => Promise<Person[]>;
  /** Starts a chat with these people, or answers with the one they have. */
  startChat: (memberIds: string[], name?: string) => Promise<Started>;
  /** Reports a message or a group to the executive board and admins. Answers whether it was sent. */
  report: (report: ReportInput) => Promise<boolean>;
  /** The ids of the messages they reported before. */
  reported: () => Promise<string[]>;

  /** What turning push on needs, until they've been asked whether to. */
  push?: { setup: PushSetup; asked: () => void };

  /** Doing either twice changes nothing. The other person isn't told. */
  block: (memberId: string) => Promise<Changed>;
  unblock: (memberId: string) => Promise<Changed>;

  /** The chapter's chats, where HQ is behind the page. */
  chapter?: ChapterChats;

  // ---- A group ----

  /** Refused with `existing` when that group has exactly these people already. */
  addPeople: (
    chatId: string,
    memberIds: string[],
  ) => Promise<Changed & { existing?: string }>;
  removePerson: (chatId: string, memberId: string) => Promise<Changed>;
  /** Who becomes a group admin if this member leaves now, or null when nobody has to. */
  nextAdmin: (chatId: string) => Promise<string | null>;
  leaveGroup: (chatId: string) => Promise<Changed>;
  setAdmin: (
    chatId: string,
    memberId: string,
    isAdmin: boolean,
  ) => Promise<Changed>;
  /** Null takes the name, the description or the photo away; one left out stays as it is. */
  saveDetails: (
    chatId: string,
    details: {
      name?: string | null;
      description?: string | null;
      /** One that was uploaded for this chat. */
      photoFileId?: string | null;
    },
  ) => Promise<Changed>;
};
