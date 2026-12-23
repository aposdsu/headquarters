import type { Connection } from "@/lib/messages/contract";
import type { Typed } from "@/lib/messages/drafts";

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
  connect: (told?: {
    /** Their session ended. What's on screen may stay until they sign in. */
    signedOut: () => void;
    /** They signed out, or someone else is signed in: nothing of theirs may stay. */
    gone: () => void;
  }) => Connection;
  /** What they typed and didn't send, kept from page to page in this tab. */
  typed?: { read: () => Typed; keep: (typed: Typed) => void };
  people: () => Promise<Person[]>;
  /** Starts a chat with these people, or answers with the one they have. */
  startChat: (memberIds: string[], name?: string) => Promise<Started>;
};
