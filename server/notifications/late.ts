import { termEndWordsNow } from "../behind-notices.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { eventReminderNow } from "../event-reminders.ts";
import { taskReminderNow } from "../task-reminders.ts";
import { termReminderNow } from "../term-notices.ts";
import { tellSpotGone } from "../waitlist.ts";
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
  /**
   * A push's own words. The push service may hold it for hours for a phone
   * that's off, and HQ can't change it by then, so they count nothing down:
   * they stay true `until` then, and it's held that long.
   */
  push?: { text: string; until: Date };
};

export type About = {
  /** The notification's own key, which says what it was made for. */
  key: string;
  memberId: string;
  href: string | null;
  text: TextPart[];
};

/** What a kind says now, or null when there's nothing left to say. */
type SayAgain = (
  db: Database,
  about: About,
  made: Words & { trueUntil: Date },
) => Promise<Words | null>;

/** A kind that isn't here is not sent once its words have passed. */
const AGAIN: Partial<Record<NotificationKind, SayAgain>> = {
  "event-reminder": (db, about) => eventReminderNow(db, about),
  "task-due": (db, about) => taskReminderNow(db, about),
  "falling-behind": (db, about) => termEndWordsNow(db, about),
  "term-review-due": (db, about) => termReminderNow(db, about),
  "no-next-term": (db, about) => termReminderNow(db, about),
  "requirements-start-due": (db, about) => termReminderNow(db, about),
  // The offer is over. That's news of its own, in HQ and by whichever way they
  // chose, so someone who has only one of the two on hears it too.
  "spot-opened": async (db, about, { trueUntil }) => {
    await tellSpotGone(db, about, trueUntil);
    return null;
  },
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
  const { trueUntil } = made;
  if (!trueUntil || now() < trueUntil) return made;
  const again = AGAIN[kind as NotificationKind];
  return again ? again(db, about, { ...made, trueUntil }) : null;
}
