import { termEndWordsNow } from "../behind-notices.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { eventReminderNow } from "../event-reminders.ts";
import { taskReminderNow } from "../task-reminders.ts";
import type { NotificationKind } from "./kinds.ts";
import type { TextPart } from "./model.ts";

// An email or a push can go hours after its notification was made: a failed
// try waits for the next one, and Gmail's daily limit holds it to the next
// day. Words like "tomorrow" may not be true by then. What sends such a
// notification says until when they are, and past that they're made again here,
// or it isn't sent. The notification in HQ stays as it was made.

/** What a notification says, in its push and its email. */
export type Words = {
  text: TextPart[];
  subject: string;
  details?: string[];
  /** When they stop being true; left out, they always are. */
  trueUntil?: Date;
};

export type About = {
  memberId: string;
  href: string | null;
  text: TextPart[];
};

/** What a kind says now, or null when there's nothing left to say. */
type SayAgain = (db: Database, about: About) => Promise<Words | null>;

/** A kind that isn't here is not sent once its words have passed. */
const AGAIN: Partial<Record<NotificationKind, SayAgain>> = {
  "event-reminder": (db, about) => eventReminderNow(db, about),
  "task-due": (db, about) => taskReminderNow(db, about),
  "falling-behind": (db, about) => termEndWordsNow(db, about),
};

/**
 * The words to send now: the ones it was made with while they're true, which
 * reads nothing, or what its kind says instead.
 */
export async function wordsNow(
  db: Database,
  kind: string,
  about: About,
  made: Words,
): Promise<Words | null> {
  if (!made.trueUntil || now() < made.trueUntil) return made;
  return (await AGAIN[kind as NotificationKind]?.(db, about)) ?? null;
}
