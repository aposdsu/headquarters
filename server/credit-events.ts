import { isUuid } from "../lib/uuid.ts";
import { and, eq, inArray } from "drizzle-orm";
import {
  audienceOf,
  closesAt,
  eventsBetween,
  theirs,
  whatTheySee,
} from "./calendar-view.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, chapterToday } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { eventCredits, terms } from "./db/schema.ts";
import { isFull, mayJoinEvent, signUpWindow } from "./events.ts";
import { isOn } from "./features/check.ts";
import type { Access } from "./permissions/check.ts";
import { setsMissed } from "./uncounted-credit.ts";
import {
  currentTerm,
  effectiveTarget,
  getRequirement,
  type Requirement,
} from "./requirements.ts";

export type CreditEvents = {
  requirement: Requirement;
  /** The first and last days they're on, "2027-03-12", in the chapter's time. */
  firstDay: string;
  lastDay: string;
  /** From now to the end of the last day. */
  from: Date;
  to: Date;
  eventIds: Set<string>;
};

/**
 * The events a member can still sign up for to get a requirement's credit
 * this term: the ones from now on that they may join, aren't signed up or
 * waiting for, and whose sign-ups haven't locked, on calendars they've hidden
 * too. One whose sign-ups haven't opened is there, since signing up later
 * counts. A full one counts while its waiting list takes them. A linked set
 * they've missed a part of gives them nothing, so its parts are left out, as
 * their own figure leaves them out. Null for a
 * requirement they don't owe this term, so an address can't show it.
 */
export async function loadCreditEvents(
  db: Database,
  access: Access,
  requirementId: string,
): Promise<CreditEvents | null> {
  if (!isUuid(requirementId)) return null;
  const term = await currentTerm(db);
  const requirement =
    term && (await getRequirement(db, requirementId, term.id));
  if (!term || !requirement) return null;
  const owed = await effectiveTarget(
    db,
    requirementId,
    term.id,
    access.memberId,
  );
  if (owed.amount === null) return null;

  const [dates] = await db
    .select({ startsOn: terms.startsOn, endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, term.id));
  const { startsOn, endsOn } = dates!;
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const at = now();
  const to = chapterDayStart(endsOn, timeZone, 1);
  const { audiences, visible } = await whatTheySee(db, access.memberId, access);
  // Only an event that starts in the term gives its credit to the term.
  const starts = chapterDayStart(startsOn, timeZone);
  const rows = visible(
    await eventsBetween(db, access.memberId, audiences, { from: at, to }),
  ).filter((e) => e.startsAt >= starts && !e.cancelledAt && !e.suggestionState);
  const giving = new Set(
    rows.length
      ? (
          await db
            .select({ eventId: eventCredits.eventId })
            .from(eventCredits)
            .where(
              and(
                eq(eventCredits.requirementId, requirementId),
                eq(eventCredits.kind, "attending"),
                // A percentage counts only events it's the main credit of.
                requirement.kind === "percentage"
                  ? eq(eventCredits.position, 0)
                  : undefined,
                inArray(
                  eventCredits.eventId,
                  rows.map((e) => e.id),
                ),
              ),
            )
        ).map((c) => c.eventId)
      : [],
  );
  const mine = await theirs(db, access.memberId, access, rows, at);
  const waitlistOn = await isOn(db, "waiting-list", access);
  // A percentage counts events attended, whatever set they're in.
  const missed = await setsMissed(
    db,
    access.memberId,
    requirement.kind === "percentage"
      ? []
      : [...new Set(rows.flatMap((e) => (giving.has(e.id) && e.linkId) || []))],
  );
  const open = rows.filter(
    (e) =>
      giving.has(e.id) &&
      !mine.has(e) &&
      !(e.linkId && missed.has(e.linkId)) &&
      signUpWindow(
        {
          signUpsOpenAt: e.signUpsOpenAt,
          signUpsLockAt: e.signUpsLockAt,
          ends: e.endsAt,
        },
        at,
      ).state !== "locked" &&
      mayJoinEvent(access, audienceOf(e)) &&
      (!isFull(e) || (waitlistOn && at < closesAt(e))),
  );
  return {
    requirement,
    firstDay: today > startsOn ? today : startsOn,
    lastDay: endsOn,
    from: at,
    to,
    eventIds: new Set(open.map((e) => e.id)),
  };
}
