import { isNotNull, sql } from "drizzle-orm";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import { calendars, events, googleCalendarsMissing } from "../../db/schema.ts";
import { deliverSoon, queuedWorkIn } from "../../jobs/outbox.ts";
import type { TextPart } from "../../notifications/model.ts";
import { sendNotificationToMembers } from "../../notifications/send.ts";
import { holdersOf } from "../../permissions/last-admin.ts";
import { sameAddress } from "../accounts.ts";
import {
  type Deps,
  calendarUrl,
  connectedAddress,
  isGone,
  request,
} from "./google-api.ts";
import { EventPage } from "./event-copies.ts";

// On how many days Google has to say it can't find a calendar before it counts
// as deleted.
export const MISSING_DAYS = 3;

export const todayInUtc = () => now().toISOString().slice(0, 10);

export type Address = string | null;

/**
 * Whether a calendar Google does find, made by one account, says that another
 * it can't find is really gone: the same account made both, and HQ still acts as
 * it. Nothing was kept of who made the older ones, so those go together.
 */
export const provesGone = (
  found: Address,
  missing: Address,
  connected: Address,
) =>
  missing === null
    ? found === null
    : found !== null &&
      connected !== null &&
      sameAddress(found, missing) &&
      sameAddress(connected, missing);

/**
 * Whether Google shows HQ, as its owner, a chapter calendar that `madeBy` made,
 * when that's the account HQ acts as.
 */
export async function seesOneBy(db: Database, deps: Deps, madeBy: Address) {
  const connected = connectedAddress(deps);
  const theirs = await db
    .select({ id: calendars.googleCalendarId, by: calendars.googleMadeBy })
    .from(calendars)
    .where(isNotNull(calendars.googleCalendarId));
  for (const { id, by } of theirs) {
    if (!provesGone(by, madeBy, connected)) continue;
    try {
      const { accessRole } = await request(
        db,
        deps,
        calendarUrl(id!, "/events?maxResults=1"),
        EventPage,
      );
      if (accessRole === "owner") return true;
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }
  return false;
}

/** Notes that Google couldn't find this calendar today. */
export async function noteMissing(db: Database, googleCalendarId: string) {
  const { days, lastOn } = googleCalendarsMissing;
  const [row] = await db
    .insert(googleCalendarsMissing)
    .values({ googleCalendarId, since: now(), days: 1, lastOn: todayInUtc() })
    .onConflictDoUpdate({
      target: googleCalendarsMissing.googleCalendarId,
      set: {
        days: sql`${days} + (${lastOn} < excluded.last_on)::int`,
        lastOn: sql`excluded.last_on`,
      },
    })
    .returning();
  return row!;
}

/** Tells the members who manage calendars, once for each `key`. */
export async function tellCalendarManagers(
  db: Database,
  deps: Deps,
  {
    key,
    text,
    subject,
    href,
  }: Record<"key" | "subject" | "href", string> & { text: TextPart[] },
) {
  const queued = await db.transaction(async (tx) => {
    const managers = [...(await holdersOf(tx, "manage-calendars"))];
    await sendNotificationToMembers(tx, managers, {
      key: `google-calendars-missing:${key}`,
      category: "system",
      kind: "google-calendars-missing",
      icon: "calendar-x",
      text,
      email: { subject },
      href,
    });
    return queuedWorkIn(tx);
  });
  if (queued) await deliverSoon(deps.qstash);
}
