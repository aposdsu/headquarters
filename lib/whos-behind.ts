import type {
  ProgressReport,
  ProgressReportRow,
  Standing,
} from "../server/progress.ts";
import { formatDuration } from "./duration.ts";
import { isBehind } from "./progress-status.ts";
import type { RequirementColor } from "./requirement-colors.ts";

/** How many of a member's requirements the box names; the rest are "+2". */
export const NAMED = 3;

/** One member in Reports' Members behind box. */
export type BehindRow = {
  memberId: string;
  name: string;
  initials: string;
  accountType: string | null;
  behindOn: number;
  /** The requirements they're behind on, in the chapter's order. */
  requirements: { name: string; color: RequirementColor }[];
  /** "3h of Service waiting to be counted", for the ones named; null for none. */
  waiting: string | null;
};

/** "a", "a and b", "a, b and c". */
const listed = (words: string[]) =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/**
 * The members behind on something: the most requirements first, then the
 * furthest behind, which is the smallest share done of the term's amounts for
 * the requirements they're behind on, then by name.
 */
export function whosBehind(report: ProgressReport): BehindRow[] {
  const behindOf = (m: ProgressReportRow) =>
    report.requirements.flatMap((r) => {
      const s = m.progress[r.requirementId];
      return s && isBehind(s.status) ? [{ r, s }] : [];
    });
  const done = (behind: { s: Standing }[]) =>
    behind.reduce((n, { s }) => n + (s.target ? s.term / s.target : 0), 0) /
    behind.length;
  return report.members
    .map((m) => ({ m, behind: behindOf(m) }))
    .filter(({ behind }) => behind.length > 0)
    .sort(
      (a, b) =>
        b.behind.length - a.behind.length ||
        done(a.behind) - done(b.behind) ||
        a.m.name.localeCompare(b.m.name),
    )
    .map(({ m, behind }) => {
      const waiting = behind
        .slice(0, NAMED)
        .flatMap(({ r, s }) =>
          s.waiting > 0
            ? `${r.kind === "hours" ? formatDuration(s.waiting) : s.waiting} of ${r.name}`
            : [],
        );
      return {
        memberId: m.memberId,
        name: m.name,
        initials: m.initials,
        accountType: m.accountType,
        behindOn: behind.length,
        requirements: behind.map(({ r }) => ({ name: r.name, color: r.color })),
        waiting: waiting.length
          ? `${listed(waiting)} waiting to be counted`
          : null,
      };
    });
}
