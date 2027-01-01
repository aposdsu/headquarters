// How a leaderboard ranks: the same in the browser (which re-ranks as the
// filter changes) and on the server.

export type BoardMember = {
  memberId: string;
  /** The preferred first name and last name, as everywhere. */
  name: string;
  initials: string;
  /** A link to their photo, or null for their initials. */
  photoUrl: string | null;
  /** "Fall 2025", or null for a member with none. */
  pnmClass: string | null;
  /** When the class started, to order classes by: "2025-08-01", "" for none. */
  classStart: string;
  /** This term's credit, in the requirement's unit (minutes for hours). */
  credit: number;
};

/** A member on a task's board: when they did it, in the chapter's time zone. */
export type TaskBoardMember = Omit<BoardMember, "credit"> & {
  /** "2026-03-04" for sorting and ties, null for a member who hasn't done it. */
  doneDay: string | null;
  /** "Mar 4", null for a member who hasn't done it. */
  doneOn: string | null;
};

export type Ranked<T> = T & { rank: number };

/**
 * One more than the number of rows with more credit, so rows with the same
 * credit share a rank and the next one skips (1, 2, 2, 4), and everyone with
 * no credit shares the rank after those who have some.
 */
export function rankByCredit<T extends { credit: number }>(
  rows: readonly T[],
): Ranked<T>[] {
  const sorted = rows.map((r) => r.credit).sort((a, b) => b - a);
  return rows.map((r) => ({
    ...r,
    // The first index holding this credit in the descending list.
    rank: sorted.indexOf(r.credit) + 1,
  }));
}

/**
 * One more than the number of members who did it on an earlier day, so the
 * same day shares a rank, and everyone who hasn't done it shares the rank
 * after those who have.
 */
export function rankByDone<T extends { doneDay?: string | null }>(
  rows: readonly T[],
): Ranked<T>[] {
  const done = rows
    .flatMap((r) => (r.doneDay ? [r.doneDay] : []))
    .sort((a, b) => a.localeCompare(b));
  return rows.map((r) => ({
    ...r,
    rank: (r.doneDay ? done.indexOf(r.doneDay) : done.length) + 1,
  }));
}

export type ClassRow = {
  /** Null for the members with no PNM class. */
  pnmClass: string | null;
  classStart: string;
  members: number;
  total: number;
  /** Rounded to a whole unit. */
  average: number;
};

/** One row per PNM class, from the members' credit. */
export function groupByClass(rows: readonly BoardMember[]): ClassRow[] {
  const groups = new Map<string, BoardMember[]>();
  for (const m of rows) {
    const key = m.pnmClass ?? "";
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups].map(([key, list]) => {
    const total = list.reduce((n, m) => n + m.credit, 0);
    return {
      pnmClass: key || null,
      classStart: list[0]!.classStart,
      members: list.length,
      total,
      average: Math.round(total / list.length),
    };
  });
}

/** Compares names the way a person reads them. */
export const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

/** 1 as "1st", 2 as "2nd", 5 as "5th", 12 as "12th", 23 as "23rd". */
export function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}
