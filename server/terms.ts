import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { terms } from "./db/schema.ts";

export type Term = { id: string; name: string };

/** The condition "this term's dates include this day", for a larger query. */
export const termIncludes = (day: string): SQL | undefined =>
  and(lte(terms.startsOn, day), gte(terms.endsOn, day));

/** Every term, newest first (the Terms list). */
export const listTerms = (db: Database) =>
  db.select().from(terms).orderBy(desc(terms.startsOn));

export async function getTerm(db: Database, id: string) {
  const [term] = await db.select().from(terms).where(eq(terms.id, id));
  return term;
}

/** This term and the ones that start after it, soonest first. */
export async function termsFrom(db: Database, termId: string): Promise<Term[]> {
  const all = await db
    .select({ id: terms.id, name: terms.name, startsOn: terms.startsOn })
    .from(terms)
    .orderBy(terms.startsOn);
  const current = all.find((t) => t.id === termId);
  if (!current) return [];
  return all
    .filter((t) => t.startsOn >= current.startsOn)
    .map(({ id, name }) => ({ id, name }));
}

/**
 * The term whose dates include today in the chapter's time zone, as a
 * member's access is read; null between terms.
 */
export async function termIncludingToday(db: Database): Promise<Term | null> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [dated] = await db
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .where(termIncludes(today));
  return dated ?? null;
}

/**
 * The term something that happened at this moment counts toward: the term
 * whose dates include that day in the chapter's time zone, or, for a day
 * between terms, the one marked current. Null when the chapter has neither.
 */
export async function termOnDay(db: Database, at: Date): Promise<Term | null> {
  const day = formatChapterTime(
    at,
    (await getChapterSettings(db)).timeZone,
    "yyyy-MM-dd",
  );
  const [dated] = await db
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .where(termIncludes(day));
  if (dated) return dated;
  const [current] = await db
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .where(eq(terms.isCurrent, true));
  return current ?? null;
}

export type TermDates = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  /** False when today is between terms and this is the one marked current. */
  includesToday: boolean;
};

/**
 * "This term" for screens that show or set something per term (a member's
 * status on the roster, Reports, What I owe, the audit log's "This term"): the
 * term whose dates include today in the chapter's time zone, or between terms
 * the one marked current. Null when the chapter has neither. Permission checks
 * don't take the fallback: between terms only admins have their permissions,
 * so they use `termIncludes` alone.
 */
export async function termDatesForToday(
  db: Database,
): Promise<TermDates | null> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const columns = {
    id: terms.id,
    name: terms.name,
    startsOn: terms.startsOn,
    endsOn: terms.endsOn,
  };
  const [dated] = await db
    .select(columns)
    .from(terms)
    .where(termIncludes(today));
  if (dated) return { ...dated, includesToday: true };
  const [current] = await db
    .select(columns)
    .from(terms)
    .where(eq(terms.isCurrent, true));
  return current ? { ...current, includesToday: false } : null;
}

/** `termDatesForToday` without the dates. */
export async function termForToday(db: Database): Promise<Term | null> {
  const term = await termDatesForToday(db);
  return term && { id: term.id, name: term.name };
}

/**
 * The day to read positions and account types on: today, or between terms the
 * nearest day of the one still marked current, so nobody drops out of what
 * they're in over a break. Null when the chapter has no term to go by.
 */
export async function dayThatCounts(
  db: Database,
): Promise<{ day: string; termId: string; today: string } | null> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  // Only the dates: the shell asks this on every page.
  const termWhere = async (which: SQL | undefined) => {
    const [term] = await db
      .select({
        id: terms.id,
        startsOn: terms.startsOn,
        endsOn: terms.endsOn,
      })
      .from(terms)
      .where(which);
    return term;
  };
  const term =
    (await termWhere(termIncludes(today))) ??
    (await termWhere(eq(terms.isCurrent, true)));
  if (!term) return null;
  const day =
    today < term.startsOn
      ? term.startsOn
      : today > term.endsOn
        ? term.endsOn
        : today;
  return { day, termId: term.id, today };
}
