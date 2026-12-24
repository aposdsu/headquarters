import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { eventSignUps, events, members } from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { deliverSoon, queuedWorkIn, type Handler } from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { wants } from "../notifications/preferences.ts";
import { sendNotification } from "../notifications/send.ts";
import { loadAccess } from "../permissions/check.ts";
import { Refusals } from "./refusals.ts";
import { escapeHtml, link, sendEmails, type Email } from "./send.ts";

// The email to everyone signed up when an event is cancelled: one outbox row
// for the whole cancellation, one email per person naming each of their dates.

export const EVENT_CANCELLED_KIND = "event-cancelled-email";

/**
 * The row's key. A date is cancelled once, so the earliest-sorting id among
 * the dates this cancellation marked names this cancellation alone.
 */
export function eventCancelledKey(eventIds: string[]): string {
  return `${EVENT_CANCELLED_KIND}:${[...eventIds].sort()[0]}`;
}

const Payload = z.object({ eventIds: z.array(z.uuid()).min(1) });

export const readEventCancelled = (payload: unknown) => Payload.parse(payload);

type Cancelled = {
  id: string;
  title: string;
  startsAt: Date;
  allDay: boolean;
};

type Send = typeof sendEmails;

/** The kind its emails are recorded as. */
const EMAIL_KIND = "event-cancelled";

/** "Tue, Mar 2" in the chapter's time zone. */
const dayOf = (at: Date, timeZone: string) =>
  formatChapterTime(at, timeZone, "EEE, MMM d");

/** One person's email, naming each of their cancelled dates. */
export function eventCancelledEmail(input: {
  to: { name: string; address: string };
  dates: Cancelled[];
  timeZone: string;
  cancelledBy: string | null;
  message: string | null;
}): Email {
  const { to, dates, timeZone, cancelledBy, message } = input;
  const when = (d: Cancelled) =>
    d.allDay
      ? dayOf(d.startsAt, timeZone)
      : formatChapterTime(d.startsAt, timeZone, "EEE, MMM d 'at' h:mm a");
  const first = dates[0]!;
  const subject =
    dates.length === 1
      ? `Cancelled: ${first.title}, ${dayOf(first.startsAt, timeZone)}`
      : `Cancelled: ${first.title}, ${dates.length} dates`;
  const who = cancelledBy ?? "An organiser";
  const intro =
    dates.length === 1
      ? `${who} cancelled ${first.title} on ${when(first)}.`
      : `${who} cancelled these events:`;
  const lines = dates.map((d) => ({
    label: `${d.title}, ${when(d)}`,
    url: appUrl(`/events/${d.id}`),
  }));
  const said = message ? `${cancelledBy ?? "They"} wrote:` : null;
  const text = [
    intro,
    ...(dates.length === 1
      ? [lines[0]!.url]
      : lines.map((l) => `${l.label}: ${l.url}`)),
    ...(said ? ["", said, message!] : []),
    "",
  ].join("\n");
  const html = [
    `<p style="margin:0 0 16px">${escapeHtml(intro)}</p>`,
    ...(dates.length === 1
      ? [
          `<p style="margin:0 0 16px">${link(lines[0]!.url, "Open the event")}</p>`,
        ]
      : [
          `<ul style="margin:0 0 16px;padding-left:20px">${lines
            .map((l) => `<li>${link(l.url, l.label)}</li>`)
            .join("")}</ul>`,
        ]),
    ...(said
      ? [
          `<p style="margin:0 0 4px">${escapeHtml(said)}</p>`,
          `<p style="margin:0 0 16px">${escapeHtml(message!)}</p>`,
        ]
      : []),
  ].join("\n");
  return {
    kind: EMAIL_KIND,
    to,
    subject,
    text,
    html,
    // Placeholder copy, not yet worded by the designer.
    footer: "You got this email because you were signed up.",
  };
}

/**
 * Tells everyone signed up (a cancelled sign-up doesn't count) to the dates
 * of one cancellation: a notification in HQ for each of their dates, and one
 * email, unless they've turned that email off. One step per person, so a
 * retry after a failure emails only the people not yet reached.
 */
export function sendEventCancelledEmails(send: Send = sendEmails): Handler {
  return async ({ payload, step, db, lastTry }) => {
    const { eventIds } = readEventCancelled(payload);
    const jobKey = eventCancelledKey(eventIds);
    const { timeZone } = await getChapterSettings(db);
    const dates = await cancelledDates(db, eventIds);
    if (!dates.length) return;
    const [by] = await db
      .select(memberNameColumns)
      .from(events)
      .innerJoin(members, eq(members.id, events.cancelledByMemberId))
      .where(eq(events.id, dates[0]!.id));
    const cancelledBy = by ? memberName(by) : null;
    const message = dates[0]!.message;

    const signedUp = await db
      .select({
        eventId: eventSignUps.eventId,
        ...memberNameColumns,
        address: members.email,
        joined: isNotNull(members.accountId).mapWith(Boolean),
      })
      .from(eventSignUps)
      .innerJoin(members, eq(members.id, eventSignUps.memberId))
      .where(
        and(
          inArray(
            eventSignUps.eventId,
            dates.map((d) => d.id),
          ),
          isNull(eventSignUps.cancelledAt),
        ),
      )
      .orderBy(asc(members.id));
    const people = new Map<
      string,
      { name: string; address: string | null; ids: Set<string> }
    >();
    for (const row of signedUp) {
      const person = people.get(row.id) ?? {
        name: memberName(row),
        // Someone who hasn't accepted their invitation sees it in HQ later.
        address: row.joined ? row.address : null,
        ids: new Set<string>(),
      };
      person.ids.add(row.eventId);
      people.set(row.id, person);
    }

    let queued = false;
    const refusals = new Refusals(db, { kind: EMAIL_KIND, jobKey, lastTry });
    for (const [memberId, person] of people) {
      const mine = dates.filter((d) => person.ids.has(d.id));
      for (const date of mine) {
        await db.transaction(async (tx) => {
          await sendNotification(tx, {
            key: `event-cancelled:${date.id}:${memberId}`,
            memberId,
            category: "events",
            kind: "event-cancelled",
            icon: "calendar-x",
            text: [
              { text: date.title, bold: true },
              { text: ` on ${dayOf(date.startsAt, timeZone)} is cancelled.` },
            ],
            href: `/events/${date.id}`,
          });
          queued ||= queuedWorkIn(tx);
        });
      }
      if (!person.address) continue;
      const address = person.address;
      // The choice is only theirs to make once they have notifications.
      if (
        !(await wants(db, memberId, "event-cancelled", "email")) &&
        (await isOn(db, "notifications", await loadAccess(db, memberId)))
      ) {
        continue;
      }
      try {
        await step(`email:${memberId}`, () =>
          send({
            db,
            jobKey,
            emails: [
              eventCancelledEmail({
                to: { name: person.name, address },
                dates: mine,
                timeZone,
                cancelledBy,
                message,
              }),
            ],
          }),
        );
      } catch (error) {
        await refusals.pass(error);
      }
    }
    // The pushes are rows of their own, for a delivery after this one.
    if (queued) await deliverSoon();
    await refusals.finish();
  };
}

/** The cancelled dates among these events, earliest first, with the message told. */
async function cancelledDates(
  db: Database,
  eventIds: string[],
): Promise<(Cancelled & { message: string | null })[]> {
  return db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      allDay: events.allDay,
      message: events.cancelMessage,
    })
    .from(events)
    .where(and(inArray(events.id, eventIds), isNotNull(events.cancelledAt)))
    .orderBy(asc(events.startsAt));
}
