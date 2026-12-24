import { and, asc, eq, gte, isNull, like, lte } from "drizzle-orm";
import { addDays, daysBetween } from "../lib/term-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { notifications, terms, termStarts } from "./db/schema.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { deliverSoon, queuedWorkIn } from "./jobs/outbox.ts";
import type { About, Words } from "./notifications/late.ts";
import {
  askForNextTerm,
  askForReview,
  askForStartDay,
  noNextSubject,
  noNextText,
  reviewSubject,
  reviewText,
  startDaySubject,
  startDayText,
} from "./notifications/new-term.ts";
import { switchedOn, termToCopy } from "./term-source.ts";
import {
  canCopy,
  isReviewed,
  whyAlone,
  type NothingToCopy,
  type Term,
} from "./term-start.ts";

// Reminders about a new term, worked out from the terms each day, so a review
// saved, a date moved or a term added needs nothing undone.

/** How many days before a term starts, and before the last one ends. */
const BEFORE_START = [14, 3];
const BEFORE_END = [30, 7];

/** From when screens say so too: with the first reminder of each. */
export const REVIEW_WITHIN = BEFORE_START[0]!;
export const LAST_WITHIN = BEFORE_END[0]!;

export type ComingUp = {
  /** Terms nobody has reviewed, that can be, with the one each carries over. */
  unreviewed: { term: Term; from: string; days: number }[];
  /** The last term, when there's none after it, while it runs or once it's over. */
  last: { term: Term; days: number } | null;
  /** Terms HQ would start, but with no term to copy, and why. */
  nothingToCopy: Map<string, NothingToCopy>;
};

/** What officers are reminded or warned of while HQ starts terms by itself. */
export async function termsComingUp(db: Database): Promise<ComingUp> {
  if (!(await switchedOn(db))) {
    return { unreviewed: [], last: null, nothingToCopy: new Map() };
  }
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const all = await db
    .select({ term: terms, start: termStarts })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .orderBy(asc(terms.startsOn));
  const from = await termToCopy(db);
  const unreviewed = all.flatMap(({ term, start }, i) => {
    const before = all[i - 1];
    // Until the term before it has started, there's nothing to review.
    const listed =
      before && (before.term.startsOn <= today || before.start?.carriedAt);
    const waits =
      start?.settledAt && !start.leftAloneBecause && !start.carriedAt;
    if (!canCopy(term.id, from) || !listed || !waits) return [];
    return term.startsOn > today && !isReviewed(start, from.id)
      ? { term, from: from.name, days: daysBetween(today, term.startsOn) }
      : [];
  });
  const last = all.at(-1)?.term;
  return {
    unreviewed,
    last:
      last && last.startsOn <= today
        ? { term: last, days: daysBetween(today, last.endsOn) }
        : null,
    nothingToCopy: new Map(
      all.flatMap(({ term, start }, i) => {
        // The chapter's first term has nothing before it to miss.
        if (!start?.settledAt || start.carriedAt || i === 0) return [];
        const why = start.leftAloneBecause ?? whyAlone(term.id, from);
        return why === "first" || why === "source-deleted"
          ? [[term.id, why] as const]
          : [];
      }),
    ),
  };
}

/**
 * The term running now, and one starting soon, whose officers haven't chosen
 * the day requirements start: until they do, nobody in it is ever behind.
 */
export async function termsWithNoStartDay(db: Database): Promise<Term[]> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  return db
    .select()
    .from(terms)
    .where(
      and(
        isNull(terms.requirementsStartOn),
        gte(terms.endsOn, today),
        lte(terms.startsOn, addDays(today, REVIEW_WITHIN)),
      ),
    )
    .orderBy(asc(terms.startsOn));
}

/** The reminder due with this many days left: the nearest one, so a missed day sends one, not two. */
const stepAt = (days: number, steps: number[]) =>
  days < 0 ? undefined : steps.filter((s) => days <= s).at(-1);

/** The sweep's task. Each reminder goes once, whoever can change settings by then. */
export const remindAboutTerms: DailyTask = async ({ db }) => {
  const { unreviewed, last } = await termsComingUp(db);
  const { timeZone } = await getChapterSettings(db);
  // The days in the subject are right until midnight.
  const until = chapterDayStart(chapterToday(timeZone), timeZone, 1);
  const once = async (
    key: string,
    send: (tx: Database) => Promise<void>,
  ): Promise<void> => {
    const queued = await db.transaction(async (tx) => {
      const [sent] = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(like(notifications.key, `${key}:%`))
        .limit(1);
      if (!sent) await send(tx);
      return queuedWorkIn(tx);
    });
    if (queued) await deliverSoon();
  };
  for (const { term, from, days } of unreviewed) {
    const step = stepAt(days, BEFORE_START);
    if (!step) continue;
    // Its first day is in the key, so one that moves is asked about afresh.
    const key = `term-review-due:${term.id}:${term.startsOn}:${step}`;
    await once(key, (tx) => askForReview(tx, key, term, from, { days, until }));
  }
  const step = last && stepAt(last.days, BEFORE_END);
  if (last && step) {
    const { term, days } = last;
    const key = `no-next-term:${term.id}:${term.endsOn}:${step}`;
    await once(key, (tx) => askForNextTerm(tx, key, term, { days, until }));
  }
  if (!(await switchedOn(db))) return;
  for (const term of await termsWithNoStartDay(db)) {
    const days = daysBetween(chapterToday(timeZone), term.startsOn);
    // Before the first day, the two reminders; from it, one a week.
    const due =
      days > 0
        ? stepAt(days, BEFORE_START)
        : `week-${Math.floor(-days / 7) + 1}`;
    const key = `requirements-start-due:${term.id}:${term.startsOn}:${due}`;
    await once(key, (tx) => askForStartDay(tx, key, term));
  }
};

/** What a reminder says when it goes late, or null once there's nothing to do. */
export async function termReminderNow(
  db: Database,
  { key }: About,
): Promise<Words | null> {
  const [kind, termId] = key.split(":");
  if (kind === "requirements-start-due") {
    const term = (await termsWithNoStartDay(db)).find((t) => t.id === termId);
    return term
      ? { text: startDayText(term), subject: startDaySubject(term) }
      : null;
  }
  const { unreviewed, last } = await termsComingUp(db);
  const { timeZone } = await getChapterSettings(db);
  const trueUntil = chapterDayStart(chapterToday(timeZone), timeZone, 1);
  if (kind === "no-next-term") {
    if (last?.term.id !== termId || last.days < 0) return null;
    return {
      text: noNextText(last.term),
      subject: noNextSubject(last.term, last.days),
      trueUntil,
    };
  }
  const due = unreviewed.find((u) => u.term.id === termId);
  return due
    ? {
        text: reviewText(due.term, due.from),
        subject: reviewSubject(due.term, due.days),
        trueUntil,
      }
    : null;
}
