// The search and filters of the report lists (Member progress, Who owes what),
// in one place so the screen, the CSV file and Copy emails and Copy phones all
// keep the same members: a download or a copy holds what the list shows, never
// just a page of it.

import type { ProgressStatus } from "../server/progress.ts";
import { money } from "./money.ts";

export const PROGRESS_SHOWS = ["everyone", "behind", "on-pace", "met"] as const;
export type ProgressShow = (typeof PROGRESS_SHOWS)[number];

export type ProgressFilters = {
  /** Part of a name, any case. */
  search?: string;
  show?: ProgressShow;
  accountTypeId?: string;
};

/** What the Member progress filters read from a row. */
export type ProgressFilterRow = {
  name: string;
  accountTypeId: string | null;
  behindOn: number;
  progress: Record<string, { status: ProgressStatus }>;
};

const hasName = (name: string, search: string | undefined) => {
  const words = search?.trim().toLocaleLowerCase();
  return !words || name.toLocaleLowerCase().includes(words);
};

/** Whether a member still has something to do once the term's requirements start. */
export const isNotStarted = (row: ProgressFilterRow) =>
  Object.values(row.progress).some((p) => p.status === "not-started");

/**
 * Whether a member belongs to a "Show" choice: behind on at least one
 * requirement; behind on none and on pace on at least one; or behind on
 * none, on pace on none and meeting at least one (a counter has no target,
 * so it counts neither way). Before the term's requirements start, someone
 * with any left to meet belongs to "everyone" alone.
 */
export function inProgressShow(row: ProgressFilterRow, show: ProgressShow) {
  if (show === "everyone") return true;
  if (show === "behind") return row.behindOn > 0;
  const states = Object.values(row.progress).map((p) => p.status);
  if (row.behindOn > 0 || isNotStarted(row)) return false;
  if (show === "on-pace") return states.includes("on-pace");
  return !states.includes("on-pace") && states.includes("met");
}

export function filterProgress<T extends ProgressFilterRow>(
  rows: readonly T[],
  f: ProgressFilters = {},
): T[] {
  return rows.filter(
    (r) =>
      hasName(r.name, f.search) &&
      (!f.accountTypeId || r.accountTypeId === f.accountTypeId) &&
      inProgressShow(r, f.show ?? "everyone"),
  );
}

export const OWES_SHOWS = ["owe", "paid", "everyone"] as const;
export type OwesShow = (typeof OWES_SHOWS)[number];

export type OwesFilters = {
  search?: string;
  accountTypeId?: string;
  /** Something they owe is past due. */
  overdueOnly?: boolean;
  /** Who owes (the default), who is paid up, or both. */
  show?: OwesShow;
};

export type OwesFilterRow = {
  name: string;
  accountTypeId: string | null;
  owedCents: number;
  /** Whether any of it is past due. */
  overdue: boolean;
  /** Whether they were charged dues or a fee in the term shown. */
  charged: boolean;
};

/**
 * The members Who owes what lists. Someone who was never charged this term and
 * owes nothing is in none of them: they haven't paid up, there was nothing to
 * pay.
 */
export function filterOwes<T extends OwesFilterRow>(
  rows: readonly T[],
  f: OwesFilters,
): T[] {
  const show = f.show ?? "owe";
  return rows.filter(
    (r) =>
      (r.charged || r.owedCents > 0) &&
      (show === "everyone" || (show === "owe") === r.owedCents > 0) &&
      hasName(r.name, f.search) &&
      (!f.accountTypeId || r.accountTypeId === f.accountTypeId) &&
      (!f.overdueOnly || r.overdue),
  );
}

/**
 * Who owes what's heading, for the members its table shows. An earlier term's
 * list (`from`) is of what's still owed from that term.
 */
export function owesHeading(
  show: OwesShow,
  shown: readonly Pick<OwesFilterRow, "owedCents">[],
  from?: string,
): string {
  const members = `${shown.length} ${shown.length === 1 ? "member" : "members"}`;
  if (show === "paid") return `${members} paid up`;
  const owing = shown.filter((r) => r.owedCents > 0);
  const owe = owing.length === 1 ? "owes" : "owe";
  const total = money(owing.reduce((s, r) => s + r.owedCents, 0));
  if (show === "owe") {
    const amount = owing.length ? ` ${total}` : "";
    return from
      ? `${members} still ${owe}${amount} from ${from}`
      : `${members} ${owe}${amount}`;
  }
  return owing.length
    ? `${members}, ${owing.length} ${owe} ${total}`
    : `${members}, nobody owes`;
}
