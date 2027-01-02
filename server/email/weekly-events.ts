import { memberName } from "../members/name.ts";
import { TZDate } from "@date-fns/tz";
import { addDays, getDay, set, startOfDay } from "date-fns";
import { and, asc, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { plural } from "../../lib/counted-words.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterTimeOnDay, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { events, members } from "../db/schema.ts";
import {
  canSeeEvent,
  countsTowardProgress,
  getEvent,
  isFull,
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

// The Sunday email: the coming week's events, a member's own and the ones they
// can sign up for.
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
        preferredFirstName: members.preferredFirstName,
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
        // Its page wouldn't open for them, whatever place they have.
        if (!canSeeEvent(access, e)) return [];
        const waitlist = (waitlistOn && waitlists.get(e.id)) || [];
        const waiting = waitingOn(
          { ...e, cancelled: false },
          waitlist,
          person.id,
          from,
        );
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
        const text = [
          standing,
          when(e, settings.timeZone),
          e.title,
          !standing && spots(e, waitlist.length),
        ];
        return { event: e, text: text.filter(Boolean).join(" · ") };
      });
      if (!lines.length) continue;
      emails.push(
        weeklyEventsEmail({
          to: {
            name: memberName(person),
            address: person.address!,
          },
          lines: lines.map((l) => ({
            text: l.text,
            url: appUrl(`/events/${l.event.id}`),
          })),
          unsubscribe: unsubscribeUrls(person.id, WEEKLY_EVENTS_KIND),
        }),
      );
    }
    if (!emails.length) return;
    await sendEmails({ db, jobKey, emails, lastTry }, google);
  };
  return { [WEEKLY_EVENTS_KIND]: handler };
}

/** The week's events, one linked line each. */
export function weeklyEventsEmail(input: {
  to: Email["to"];
  lines: { text: string; url: string }[];
  unsubscribe: NonNullable<Email["unsubscribe"]>;
}): Email {
  const { lines } = input;
  return {
    kind: WEEKLY_EVENTS_KIND,
    to: input.to,
    subject: `This week: ${plural(lines.length, "event")}`,
    text: lines.map((l) => `${l.text}\n${l.url}`).join("\n\n"),
    html: lines
      .map(
        (l) =>
          `<p style="margin:0 0 12px"><a href="${escapeHtml(l.url)}" style="color:#0969DA;text-decoration:underline">${escapeHtml(l.text)}</a></p>`,
      )
      .join(""),
    align: "left",
    unsubscribe: input.unsubscribe,
  };
}

/** "Thu, Mar 18 · 7:00 PM" */
const when = (e: EventDetail, timeZone: string) =>
  `${formatChapterTime(e.starts, timeZone, "EEE, MMM d")} · ${
    e.allDay ? "All day" : formatChapterTime(e.starts, timeZone, "h:mm a")
  }`;

/** "6 spots left", "Full · 3 waiting", or null with no limit. */
function spots(e: EventDetail, waiting: number): string | null {
  if (e.attendanceLimit === null) return null;
  if (isFull(e)) return waiting > 0 ? `Full · ${waiting} waiting` : "Full";
  const left = e.attendanceLimit - e.spotsTaken - e.heldSpots;
  return `${plural(left, "spot")} left`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
