import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { money } from "../lib/money.ts";
import { dayDate } from "../lib/term-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterTimeOnDay } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { duesTerms, memberAccountTypes, members, terms } from "./db/schema.ts";
import { leftOn, loadAccounts } from "./dues.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { moveWaitingJobs, scheduleJob } from "./jobs/schedule.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";

// The reminder that dues are coming due: one job per term, a week before the
// due date, which tells each member who still owes some of that term's dues
// how much they have left to pay.

const DUES_REMINDER_KIND = "dues-reminder";

const DAYS_BEFORE = 7;

/** The hour of the day, in the chapter's time zone, the reminder goes. */
const SEND_HOUR = 9;

const payload = z.object({ termId: z.uuid(), dueOn: z.iso.date() });

/**
 * Saves the term's reminder job for its due date. Call it inside the action
 * that sets the dues. A reminder whose time has already passed isn't made.
 * A changed due date makes a job of its own, and the old one finds the date
 * changed and sends nothing.
 */
export async function scheduleDuesReminder(
  tx: Database,
  term: { id: string; dueOn: string },
): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  const at = sendTime(term.dueOn, timeZone);
  if (at.getTime() <= now().getTime()) return;
  await scheduleJob(tx, getQStash(), {
    key: `${DUES_REMINDER_KIND}:${term.id}:${term.dueOn}`,
    kind: DUES_REMINDER_KIND,
    payload: { termId: term.id, dueOn: term.dueOn },
    timing: "reminder",
    due: at,
  });
}

const sendTime = (dueOn: string, timeZone: string) =>
  chapterTimeOnDay(dueOn, timeZone, SEND_HOUR, -DAYS_BEFORE);

/** Moves the reminders already waiting, after the chapter's time zone changed. */
export async function moveDuesReminders(tx: Database): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  await moveWaitingJobs(tx, getQStash(), [DUES_REMINDER_KIND], async (job) => ({
    due: sendTime(payload.parse(job.payload).dueOn, timeZone),
  }));
}

/** The handler for "dues-reminder" jobs. */
export function duesReminderHandlers(): Handlers {
  return {
    [DUES_REMINDER_KIND]: async ({ payload: raw, db }) => {
      const asked = payload.parse(raw);
      const [term] = await db
        .select({ name: terms.name, dueOn: duesTerms.dueOn })
        .from(duesTerms)
        .innerJoin(terms, eq(terms.id, duesTerms.termId))
        .where(eq(duesTerms.termId, asked.termId));
      // Dues set again for another day since: that day has its own job.
      if (!term || term.dueOn !== asked.dueOn) return;

      const queued = await db.transaction(async (tx) => {
        const holders = await tx
          .select({ memberId: memberAccountTypes.memberId })
          .from(memberAccountTypes)
          .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
          .where(
            and(
              eq(memberAccountTypes.termId, asked.termId),
              isNull(members.removedAt),
            ),
          );
        const accounts = await loadAccounts(
          tx,
          holders.map((h) => h.memberId),
        );
        // What's left differs by member, so members with the same left are told together.
        const byLeft = new Map<number, string[]>();
        for (const account of accounts.values()) {
          const dues = account.charges.find(
            (c) => c.kind === "dues" && c.termId === asked.termId,
          );
          const left = dues ? leftOn(dues) : 0;
          if (!left) continue;
          const group = byLeft.get(left) ?? [];
          group.push(account.memberId);
          byLeft.set(left, group);
        }
        const name = `${term.name} dues`;
        const day = dayDate(term.dueOn);
        for (const [cents, memberIds] of byLeft) {
          await sendNotificationToMembers(tx, memberIds, {
            key: `dues:${asked.termId}:${term.dueOn}`,
            category: "money",
            kind: "dues",
            icon: "wallet",
            text: [
              { text: `You owe ${money(cents)} for ` },
              { text: name, bold: true },
              { text: `, due ${day}.` },
            ],
            href: "/owe",
            email: { subject: `${name} are due ${day}` },
          });
        }
        return queuedWorkIn(tx);
      });
      if (queued) await deliverSoon();
    },
  };
}
