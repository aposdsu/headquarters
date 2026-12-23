import { TZDate } from "@date-fns/tz";
import { addDays, getDay, set, startOfDay } from "date-fns";
import { and, asc, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { spotsOf } from "../../lib/counted-words.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterTimeOnDay, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { events, members } from "../db/schema.ts";
import {
  countsTowardProgress,
  getEvent,
  mayJoinEvent,
  signUpWindow,
} from "../events.ts";
import type { EventDetail } from "../events.ts";
import { isOn } from "../features/check.ts";
import type { GoogleDeps } from "../google/client.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import { deliverSoon, type Handler, type Handlers } from "../jobs/outbox.ts";
import { moveWaitingJobs, scheduleJob } from "../jobs/schedule.ts";
import { appUrl } from "../jobs/qstash.ts";
import { wants } from "../notifications/preferences.ts";
import { unsubscribeUrls } from "../notifications/unsubscribe.ts";
import { loadAccess } from "../permissions/check.ts";
import { loadWaitlists, waitingOn } from "../waitlist.ts";
import { EMAIL_BATCH_SIZE, queueInBatches } from "./batches.ts";
import { sendEmails, type Email } from "./send.ts";

// The Sunday email: the events a member can sign up for in the coming week.
// A daily task schedules each Sunday's job. Its handler sends one email per
// member, or with many members queues a row for each batch of them.

export const WEEKLY_EVENTS_KIND = "weekly-events";

/** The Sunday hour the email goes, in the chapter's time zone. */
const SEND_HOUR = 18;

/** The next Sunday at 6:00 PM in the chapter's time zone, after `from`. */
export function nextSundaySend(from: Date, timeZone: string): Date {
  const local = new TZDate(from, timeZone);
  const sunday = addDays(startOfDay(local), (7 - getDay(local)) % 7);
  const at = set(sunday, { hours: SEND_HOUR });
  return new Date((at > local ? at : addDays(at, 7)).getTime());
}

/** Daily task: make sure the coming Sunday's email is scheduled. */
export function createWeeklyEventsTask(): DailyTask {
  return async ({ db, qstash }) => {
    const { timeZone } = await getChapterSettings(db);
    const sendAt = nextSundaySend(now(), timeZone);
    await scheduleJob(db, qstash, {
      key: `${WEEKLY_EVENTS_KIND}:${formatChapterTime(sendAt, timeZone, "yyyy-MM-dd")}`,
      kind: WEEKLY_EVENTS_KIND,
      payload: { sendAt: sendAt.toISOString() },
      timing: "reminder",
      due: sendAt,
    });
  };
}

/** Moves the Sunday email already waiting, after the chapter's time zone changed. */
export async function moveWeeklyEvents(tx: Database): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  await moveWaitingJobs(tx, [WEEKLY_EVENTS_KIND], async (job) => {
    // Its key names the Sunday, whatever zone it was made in.
    const sunday = job.key.slice(WEEKLY_EVENTS_KIND.length + 1);
    const due = chapterTimeOnDay(sunday, timeZone, SEND_HOUR);
    return { due, payload: { sendAt: due.toISOString() } };
  });
}

const payload = z.object({
  sendAt: z.iso.datetime(),
  /** The members one batch is for. The Sunday's own job has none. */
  memberIds: z.array(z.uuid()).optional(),
});

/** The handler for "weekly-events" jobs; tests pass the fake Google's `deps`. */
export function weeklyEventsHandlers({
  google,
}: { google?: GoogleDeps } = {}): Handlers {
  const handler: Handler = async ({ payload: raw, step, db, lastTry }) => {
    const { memberIds, ...job } = payload.parse(raw);
    const sendAt = new Date(job.sendAt);
    const jobKey = `${WEEKLY_EVENTS_KIND}:${sendAt.toISOString()}`;
    const settings = await getChapterSettings(db);
    const until = new Date(
      addDays(new TZDate(sendAt, settings.timeZone), 7).getTime(),
    );
    // Sent late, it leaves out what has already started.
    const from = new Date(Math.max(sendAt.getTime(), now().getTime()));
    // Events starting from the send to the next Sunday's: each lands in one email.
    const ids = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          gte(events.startsAt, from),
          lt(events.startsAt, until),
          isNull(events.closedAt),
          countsTowardProgress,
        ),
      )
      .orderBy(asc(events.startsAt));
    const coming: EventDetail[] = [];
    for (const { id } of ids) {
      const event = await getEvent(db, id);
      if (event) coming.push(event);
    }
    if (!coming.length) return;
    const waitlists = await loadWaitlists(
      db,
      coming.map((e) => e.id),
    );

    const people = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        address: members.email,
      })
      .from(members)
      .where(
        and(
          isNull(members.removedAt),
          isNotNull(members.email),
          // Someone who hasn't accepted their invitation can't open HQ yet.
          isNotNull(members.accountId),
          memberIds ? inArray(members.id, memberIds) : undefined,
        ),
      )
      .orderBy(asc(members.id));

    // Working out what each of them can sign up for takes time too, so a
    // batch does its own.
    if (!memberIds && people.length > EMAIL_BATCH_SIZE) {
      await step("batches", () =>
        db.transaction((tx) =>
          queueInBatches(
            tx,
            { key: jobKey, kind: WEEKLY_EVENTS_KIND, payload: job },
            people.map((p) => p.id),
          ),
        ),
      );
      await deliverSoon();
      return;
    }

    const emails: Email[] = [];
    for (const person of people) {
      if (!(await wants(db, person.id, WEEKLY_EVENTS_KIND, "email"))) continue;
      const access = await loadAccess(db, person.id);
      // The email's links open events, which need both features on.
      if (
        !(await isOn(db, "notifications", access)) ||
        !(await isOn(db, "events", access))
      ) {
        continue;
      }
      const waitlistOn = await isOn(db, "waiting-list", access);
      const lines = coming.flatMap((e) => {
        const waiting = waitlistOn
          ? waitingOn(
              { ...e, cancelled: false },
              waitlists.get(e.id) ?? [],
              person.id,
              from,
            )
          : null;
        // A place they have is theirs even when who can sign up was narrowed
        // since. Someone still waiting then is passed over, so it's left out.
        const own = e.signedUpIds.includes(person.id)
          ? "Signed up"
          : waiting?.kind === "held"
            ? `Spot held until ${formatChapterTime(waiting.until, settings.timeZone, "h:mm a EEE, MMM d")}`
            : null;
        const offered =
          mayJoinEvent(access, e) && signUpWindow(e, from).state !== "locked";
        if (!own && !offered) return [];
        const standing = own ?? (waiting && "Waiting list");
        return { event: e, text: line(e, standing, settings.timeZone) };
      });
      if (!lines.length) continue;
      const n = lines.length;
      emails.push({
        kind: WEEKLY_EVENTS_KIND,
        to: {
          name: `${person.firstName} ${person.lastName}`,
          address: person.address!,
        },
        subject: `This week: ${n} ${n === 1 ? "event" : "events"} you can sign up for`,
        text: lines
          .map((l) => `${l.text}\n${appUrl(`/events/${l.event.id}`)}`)
          .join("\n\n"),
        html: lines
          .map(
            (l) =>
              `<p style="margin:0 0 12px"><a href="${escapeHtml(appUrl(`/events/${l.event.id}`))}" style="color:#0969DA;text-decoration:underline">${escapeHtml(l.text)}</a></p>`,
          )
          .join(""),
        unsubscribe: unsubscribeUrls(person.id, WEEKLY_EVENTS_KIND),
      });
    }
    if (!emails.length) return;
    await sendEmails({ db, jobKey, emails, lastTry }, google);
  };
  return { [WEEKLY_EVENTS_KIND]: handler };
}

/**
 * "Thu, Mar 18 · 7:00 PM · Trivia night · 6 of 12 spots", or where the member
 * stands first and no spots: "Signed up · Thu, Mar 18 · 7:00 PM · Trivia night".
 */
function line(
  e: EventDetail,
  standing: string | null,
  timeZone: string,
): string {
  const parts = [
    ...(standing ? [standing] : []),
    formatChapterTime(e.starts, timeZone, "EEE, MMM d"),
    e.allDay ? "All day" : formatChapterTime(e.starts, timeZone, "h:mm a"),
    e.title,
  ];
  if (!standing && e.attendanceLimit !== null) {
    parts.push(spotsOf(e.spotsTaken, e.attendanceLimit));
  }
  return parts.join(" · ");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
