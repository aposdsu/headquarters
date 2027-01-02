import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { events, eventSignUps, members } from "../db/schema.ts";
import { Refusals } from "../email/refusals.ts";
import { sendEmails } from "../email/send.ts";
import { isOn } from "../features/check.ts";
import {
  deliverSoon,
  queuedWorkIn,
  queueSideEffect,
  type Handler,
} from "../jobs/outbox.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { loadAccess } from "../permissions/check.ts";
import { NOTIFICATION_EMAIL, notificationEmail } from "./email.ts";
import type { NotificationIcon, TextPart } from "./model.ts";
import { wants } from "./preferences.ts";
import { sendNotification } from "./send.ts";

// Telling everyone signed up that an event's time or place changed: one
// outbox row for the whole save, however many dates and people it reaches.

export const EVENT_CHANGED_KIND = "event-changed-notice";

const Payload = z.object({
  /** Names the save, so a later change to the same event tells people again. */
  at: z.string(),
  changes: z
    .array(
      z.object({
        eventId: z.uuid(),
        time: z.boolean(),
        place: z.boolean(),
      }),
    )
    .min(1),
});

export const readEventChanged = (payload: unknown) => Payload.parse(payload);

type Change = z.infer<typeof Payload>["changes"][number];

/** What events' times and places are, to tell what a save changed. */
export async function timesAndPlaces(tx: Database, eventIds: string[]) {
  return tx
    .select({
      id: events.id,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      allDay: events.allDay,
      locations: events.locations,
    })
    .from(events)
    .where(inArray(events.id, eventIds));
}

type TimeAndPlace = Awaited<ReturnType<typeof timesAndPlaces>>[number];

const placeOf = (e: Pick<TimeAndPlace, "locations">) =>
  e.locations.map((l) => l.text).join(", ");

/** Queues the notice for the dates whose time or place a save changed. */
export async function queueEventChanged(
  tx: Database,
  eventId: string,
  before: TimeAndPlace[],
  at: Date,
): Promise<void> {
  const after = await timesAndPlaces(
    tx,
    before.map((e) => e.id),
  );
  const changes: Change[] = after.flatMap((event) => {
    const was = before.find((e) => e.id === event.id)!;
    const time =
      was.startsAt.getTime() !== event.startsAt.getTime() ||
      was.endsAt.getTime() !== event.endsAt.getTime() ||
      was.allDay !== event.allDay;
    // A place taken away leaves nothing to say about where it is now.
    const place = placeOf(was) !== placeOf(event) && placeOf(event) !== "";
    return time || place ? [{ eventId: event.id, time, place }] : [];
  });
  if (!changes.length) return;
  await queueSideEffect(tx, {
    key: `${EVENT_CHANGED_KIND}:${eventId}:${at.toISOString()}`,
    kind: EVENT_CHANGED_KIND,
    payload: { at: at.toISOString(), changes },
  });
}

/** "Sat, Mar 20, 9:00 AM–12:00 PM", with both days when it runs past one. */
function whenWords(e: TimeAndPlace, timeZone: string): string {
  const at = (d: Date, pattern: string) =>
    formatChapterTime(d, timeZone, pattern);
  // An end at midnight belongs to the day before.
  const lastMoment = new Date(e.endsAt.getTime() - 1);
  const oneDay = at(e.startsAt, "yyyy-MM-dd") === at(lastMoment, "yyyy-MM-dd");
  const day = at(e.startsAt, "EEE, MMM d");
  if (e.allDay) {
    return oneDay ? day : `${day} – ${at(lastMoment, "EEE, MMM d")}`;
  }
  return oneDay
    ? `${day}, ${at(e.startsAt, "h:mm a")}–${at(e.endsAt, "h:mm a")}`
    : `${day}, ${at(e.startsAt, "h:mm a")} – ${at(e.endsAt, "EEE, MMM d, h:mm a")}`;
}

export function notice(
  title: string,
  event: TimeAndPlace,
  change: Change,
  timeZone: string,
): { icon: NotificationIcon; text: TextPart[]; subject: string } {
  const name = { text: title, bold: true };
  if (!change.time) {
    return {
      icon: "map-pin",
      text: [name, { text: ` is now at ${placeOf(event)}.` }],
      subject: `${title} has a new place`,
    };
  }
  const when = whenWords(event, timeZone);
  const day = formatChapterTime(event.startsAt, timeZone, "EEE, MMM d");
  return {
    icon: "calendar-clock",
    text: [
      name,
      {
        text: change.place
          ? ` moved to ${when}, at ${placeOf(event)}.`
          : ` moved to ${when}.`,
      },
    ],
    subject: change.place
      ? `${title} moved to ${day}, at a new place`
      : `${title} moved to ${day}`,
  };
}

/**
 * Gives everyone signed up a notification for each of their changed dates,
 * and one email however many dates that is.
 */
export function sendEventChangedNotices(send = sendEmails): Handler {
  return async ({ payload, db, lastTry }) => {
    const { at, changes } = readEventChanged(payload);
    const jobKey = `${EVENT_CHANGED_KIND}:${changes[0]!.eventId}:${at}`;
    const settings = await getChapterSettings(db);
    const dates = await db
      .select({ id: events.id, title: events.title })
      .from(events)
      .where(
        and(
          inArray(
            events.id,
            changes.map((c) => c.eventId),
          ),
          // A date cancelled since has its own notice.
          isNull(events.cancelledAt),
        ),
      )
      .orderBy(asc(events.startsAt));
    if (!dates.length) return;
    const ids = dates.map((d) => d.id);
    const current = await timesAndPlaces(db, ids);
    const signedUp = await db
      .select({
        eventId: eventSignUps.eventId,
        ...memberNameColumns,
        address: members.email,
      })
      .from(eventSignUps)
      .innerJoin(members, eq(members.id, eventSignUps.memberId))
      .where(
        and(
          inArray(eventSignUps.eventId, ids),
          isNull(eventSignUps.cancelledAt),
        ),
      )
      .orderBy(asc(members.id));

    let queued = false;
    const refusals = new Refusals(db, {
      kind: NOTIFICATION_EMAIL,
      jobKey,
      lastTry,
    });
    for (const memberId of new Set(signedUp.map((s) => s.id))) {
      const rows = signedUp.filter((s) => s.id === memberId);
      const made: (ReturnType<typeof notice> & { id: string })[] = [];
      for (const date of dates) {
        if (!rows.some((r) => r.eventId === date.id)) continue;
        const told = notice(
          date.title,
          current.find((e) => e.id === date.id)!,
          changes.find((c) => c.eventId === date.id)!,
          settings.timeZone,
        );
        await db.transaction(async (tx) => {
          const { id } = await sendNotification(tx, {
            key: `event-moved:${date.id}:${at}:${memberId}`,
            memberId,
            category: "events",
            kind: "event-moved",
            icon: told.icon,
            text: told.text,
            href: `/events/${date.id}`,
          });
          if (id) made.push({ id, ...told });
          queued ||= queuedWorkIn(tx);
        });
      }
      if (made.length === 0) continue;
      const address = rows[0]!.address;
      if (!address || !(await wants(db, memberId, "event-moved", "email"))) {
        continue;
      }
      if (!(await isOn(db, "notifications", await loadAccess(db, memberId)))) {
        continue;
      }
      const [first, ...rest] = made;
      const email = {
        db,
        jobKey,
        emails: [
          notificationEmail({
            memberId,
            kind: "event-moved",
            to: { name: memberName(rows[0]!), address },
            subject: first!.subject,
            parts: rest.length
              ? [...first!.text, { text: ` And ${rest.length} more.` }]
              : first!.text,
            path: rest.length
              ? "/notifications"
              : `/notifications/open/${first!.id}`,
            app: appName(settings),
          }),
        ],
      };
      try {
        await send(email);
      } catch (error) {
        await refusals.pass(error);
      }
    }
    // The pushes are rows of their own, for a delivery after this one.
    if (queued) await deliverSoon();
    await refusals.finish();
  };
}
