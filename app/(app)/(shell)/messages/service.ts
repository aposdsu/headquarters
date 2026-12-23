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

export type MessagesService = {
  /** The member looking. */
  me: string;
  connect: () => Connection;
  people: () => Promise<Person[]>;
  /** Starts a chat with these people, or answers with the one they have. */
  startChat: (memberIds: string[], name?: string) => Promise<Started>;
};
