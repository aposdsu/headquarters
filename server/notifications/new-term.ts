import { isNull } from "drizzle-orm";
import { startDayHref } from "../../lib/requirements-start.ts";
import { dayDate } from "../../lib/term-dates.ts";
import { nextWaking, type WakingHours } from "../../lib/waking-hours.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { can, loadTermAccess } from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";
import type { Permission } from "../permissions/list.ts";
import type { TextPart } from "./model.ts";
import { sendNotificationToMembers } from "./send.ts";
import { withNotificationsOn, withSwitchOn } from "./switch.ts";

// What HQ tells the people who can change the chapter's settings about a new
// term: to review it before it starts, that it started without a review, and
// that there's no term after the last one. Whoever can change term dates is
// also asked for the day its requirements start.

type Term = { id: string; name: string; startsOn: string; endsOn: string };

const inDays = (days: number) =>
  days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;

export const reviewText = (term: Term, from: string): TextPart[] => [
  { text: term.name, bold: true },
  {
    text: ` starts on ${dayDate(term.startsOn)}. Review what carries over from ${from}.`,
  },
];
export const reviewSubject = (term: Term, days: number) =>
  `${term.name} starts ${inDays(days)}: review what carries over`;

export const noNextText = (term: Term): TextPart[] => [
  { text: term.name, bold: true },
  {
    text: ` ends on ${dayDate(term.endsOn)}, and there's no term after it. Add the next one.`,
  },
];
export const noNextSubject = (term: Term, days: number) =>
  `${term.name} ends ${inDays(days)}, and there's no term after it`;

// Placeholder copy, not yet worded by the designer.
export const startDayText = (term: Term): TextPart[] => [
  { text: term.name, bold: true },
  {
    text: " needs the day its requirements start. Until someone chooses it, nobody is behind.",
  },
];
export const startDaySubject = (term: Term) =>
  `Choose when requirements start in ${term.name}`;

const NEEDS = "change-chapter-settings";

/** Everyone who can do this today: only admins between terms. */
async function officers(
  tx: Database,
  needs: Permission = NEEDS,
): Promise<string[]> {
  return withNotificationsOn(tx, [...(await holdersOf(tx, needs))]);
}

/**
 * Whoever can in the term that's starting. The night before, that leaves out
 * someone who can today and loses it at midnight.
 */
async function officersFrom(tx: Database, termId: string): Promise<string[]> {
  const everyone = await tx
    .select({ id: members.id })
    .from(members)
    .where(isNull(members.removedAt));
  const ids = everyone.map((m) => m.id);
  const access = await loadTermAccess(tx, [termId], ids);
  return withNotificationsOn(
    tx,
    ids.filter((id) => can(access(termId, id), NEEDS)),
  );
}

/** `until` is when the days in the subject stop being right. */
export async function askForReview(
  tx: Database,
  key: string,
  term: Term,
  from: string,
  { days, until }: { days: number; until: Date },
): Promise<void> {
  await sendNotificationToMembers(tx, await officers(tx), {
    key,
    category: "members",
    kind: "term-review-due",
    icon: "calendar-range",
    text: reviewText(term, from),
    href: `/settings/chapter/terms/${term.id}/start`,
    email: { subject: reviewSubject(term, days) },
    trueUntil: until,
  });
}

/**
 * Sent as the term starts, which is usually just before midnight. Whoever
 * started it themselves, by adding it late say, knows already.
 */
export async function tellStartedUnreviewed(
  tx: Database,
  term: Term,
  byMemberId: string | null,
  { waking, timeZone }: { waking: WakingHours; timeZone: string },
): Promise<void> {
  const others = (await officersFrom(tx, term.id)).filter(
    (id) => id !== byMemberId,
  );
  await sendNotificationToMembers(tx, others, {
    key: `term-started-unreviewed:${term.id}`,
    category: "members",
    kind: "term-started-unreviewed",
    icon: "calendar-range",
    text: [
      { text: term.name, bold: true },
      {
        text: " started without a review, so last term's officers carried on. Check who holds each position.",
      },
    ],
    href: `/groups/assign?term=${term.id}`,
    email: { subject: `${term.name} started with last term's officers` },
    pushFrom: nextWaking(now(), waking, timeZone),
  });
}

export async function askForNextTerm(
  tx: Database,
  key: string,
  term: Term,
  { days, until }: { days: number; until: Date },
): Promise<void> {
  await sendNotificationToMembers(tx, await officers(tx), {
    key,
    category: "members",
    kind: "no-next-term",
    icon: "calendar-range",
    text: noNextText(term),
    href: "/settings/chapter/terms",
    email: { subject: noNextSubject(term, days) },
    trueUntil: until,
  });
}

/** Goes to whoever Requirements is on for, whether or not HQ starts terms by itself. */
export async function askForStartDay(
  tx: Database,
  key: string,
  term: Term,
): Promise<void> {
  const choosers = await officers(tx, "change-term-dates");
  const to = await withSwitchOn(tx, "requirements", choosers);
  await sendNotificationToMembers(tx, to, {
    key,
    category: "members",
    kind: "requirements-start-due",
    icon: "calendar-range",
    text: startDayText(term),
    href: startDayHref(term.id),
    email: { subject: startDaySubject(term) },
  });
}
