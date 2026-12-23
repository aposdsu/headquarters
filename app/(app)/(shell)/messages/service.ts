import type { Connection } from "@/lib/messages/contract";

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

/** What a change to a group answers. `words` say why not, when it's something the member can act on. */
export type Changed = { ok: true } | { ok: false; words: string | null };

export type MessagesService = {
  /** The member looking. */
  me: string;
  connect: () => Connection;
  people: () => Promise<Person[]>;
  /** Starts a chat with these people, or answers with the one they have. */
  startChat: (memberIds: string[], name?: string) => Promise<Started>;

  // ---- A group ----

  /** `existing` is another group that has exactly these people already: nobody was added. */
  addPeople: (
    chatId: string,
    memberIds: string[],
  ) => Promise<
    | { ok: true; existing: { id: string; name: string | null } | null }
    | { ok: false; words: string | null }
  >;
  removePerson: (chatId: string, memberId: string) => Promise<Changed>;
  /** Who becomes a group admin if this member leaves now, or null when nobody has to. */
  nextAdmin: (chatId: string) => Promise<string | null>;
  leaveGroup: (chatId: string) => Promise<Changed>;
  setAdmin: (
    chatId: string,
    memberId: string,
    isAdmin: boolean,
  ) => Promise<Changed>;
  /** Null takes the name or the description away; one left out stays as it is. */
  saveDetails: (
    chatId: string,
    details: { name?: string | null; description?: string | null },
  ) => Promise<Changed>;
};
