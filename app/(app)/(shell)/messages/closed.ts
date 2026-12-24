import type { ConnectionState, Refusal } from "@/lib/messages/contract";
import { may } from "@/lib/messages/may";
import { LIMITS, type ChatView } from "@/lib/messages/shapes";
import { SENDING_OFF } from "@/server/messages/sending-off";
import { clockTime, firstName, shortDate } from "./words";

// When someone can't write in a chat, and why a message wasn't taken.

/**
 * While a chat is put back as it was, and nobody can read or write there.
 * Placeholder words, until the design has some for this.
 */
export const RESTORING = {
  title: "This chat is being restored.",
  next: "Try again in a little while.",
};

/** What the box's place says when nobody can write from here, or null for the box. */
export function closedSays(
  chat: ChatView,
  connection: ConnectionState,
  timeZone: string,
): string | null {
  if (connection.is === "paused")
    return `Messages are paused until ${clockTime(connection.until, timeZone)}. HQ reached today's limit for messages. What you typed is kept.`;
  const { you, readOnly, settings } = chat;
  if (readOnly) {
    const until = shortDate(readOnly.until, timeZone);
    return readOnly.why === "deleted"
      ? `This chat was deleted. You can read it until ${until}.`
      : `This chat's group was deleted. You can read it until ${until}.`;
  }
  if (!you.inChat)
    return "You're no longer in this group. You can still read it.";
  if (!you.maySend) return SENDING_OFF;
  if (!chat.takesMessages) {
    const [other] = chat.first;
    if (other?.gone === "left-chapter")
      return `${firstName(other.name)} is no longer in the chapter, so you can't message them. You can still read this chat.`;
    if (!other || other.gone)
      return "They're no longer in the chapter, so you can't message them. You can still read this chat.";
    return `${firstName(other.name)} can't get messages right now.`;
  }
  if (may(you, chat, "write")) return null;
  const who =
    settings?.write === "admins"
      ? "Only group admins can write here."
      : "Only some people can write here.";
  return may(you, chat, "react") ? `${who} You can still react and vote.` : who;
}

/** The line above the box: too long, or why the last one wasn't taken. */
export function problemWith(
  text: string,
  refused: { why: Refusal; until?: number } | undefined,
  timeZone: string,
): { words: string; stops: boolean } | null {
  const { length } = text.trim();
  if (length > LIMITS.text) {
    const [most, this_] = [LIMITS.text, length].map((n) =>
      n.toLocaleString("en-US"),
    );
    return {
      words: `Messages can be up to ${most} characters. This one is ${this_}.`,
      stops: true,
    };
  }
  const more = refused?.until
    ? ` You can send more after ${clockTime(refused.until, timeZone)}.`
    : "";
  switch (refused?.why) {
    case "too-fast":
      return {
        words:
          "You're sending messages too quickly. Wait a minute and try again.",
        stops: false,
      };
    case "day-limit":
      return {
        words: `You've reached today's limit for messages.${more}`,
        stops: true,
      };
    case "chat-day-limit":
      return {
        words: `This group has reached today's limit for messages.${more}`,
        stops: true,
      };
    case "closed":
      return { words: `${RESTORING.title} ${RESTORING.next}`, stops: false };
    default:
      return null;
  }
}
