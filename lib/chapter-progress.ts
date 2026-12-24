import type { ProgressReport, ProgressReportRow } from "../server/progress.ts";
import type { Kind } from "../server/requirements.ts";
import { formatDuration } from "./duration.ts";
import { isBehind } from "./progress-status.ts";
import {
  filterProgress,
  isNotStarted,
  type ProgressShow,
} from "./report-filters.ts";

/** How the whole chapter stands on one requirement, counting members. */
export type ChapterRequirement = {
  requirementId: string;
  name: string;
  kind: Kind;
  /** The credit that counts for everyone with any, in the requirement's unit. */
  total: number;
  /** How many owe it: met, on pace, behind and not started add up to this. */
  owing: number;
  met: number;
  onPace: number;
  /** Behind on it, those who can't meet it any more among them. */
  behind: number;
  cantMeet: number;
  /** Those who haven't met it, until the term's requirements start. */
  notStarted: number;
  /** A percentage requirement's average attendance, or null before any event is done. */
  average: number | null;
};

export type ChapterProgress = {
  requirements: ChapterRequirement[];
  /** Everyone who owes a requirement, each counted once, as Member progress's Show does. */
  members: {
    owing: number;
    behind: number;
    onPace: number;
    met: number;
    notStarted: number;
  };
};

/**
 * How much of a percentage requirement's events done so far the members went
 * to, on average, as a whole percent; null before any event is done.
 */
export function averageAttendance(
  rows: readonly ProgressReportRow[],
  requirementId: string,
): number | null {
  const rates = rows.flatMap((m) => {
    const s = m.progress[requirementId];
    return s?.attendance && s.attendance.done > 0
      ? [s.term / s.attendance.done]
      : [];
  });
  if (rates.length === 0) return null;
  const mean = rates.reduce((n, rate) => n + rate, 0) / rates.length;
  return Math.round(mean * 100);
}

/** "1,912h", "312": credit added up over many members. */
export function totalFigure(kind: Kind, n: number): string {
  return kind === "hours"
    ? formatDuration(n).replace(/^\d+/, (hours) =>
        Number(hours).toLocaleString("en-US"),
      )
    : n.toLocaleString("en-US");
}

/** The chapter's progress in a term, added up from Member progress's rows. */
export function chapterProgress(report: ProgressReport): ChapterProgress {
  const count = (show: ProgressShow) =>
    filterProgress(report.members, { show }).length;
  const members = {
    behind: count("behind"),
    onPace: count("on-pace"),
    met: count("met"),
    notStarted: report.members.filter(isNotStarted).length,
  };
  return {
    requirements: report.requirements.map((r) => {
      const all = report.members.flatMap(
        (m) => m.progress[r.requirementId] ?? [],
      );
      const owe = all.filter((s) => s.target !== null);
      const are = (status: string) =>
        owe.filter((s) => s.status === status).length;
      return {
        requirementId: r.requirementId,
        name: r.name,
        kind: r.kind,
        total: all.reduce((n, s) => n + s.term, 0),
        owing: owe.length,
        met: are("met"),
        onPace: are("on-pace"),
        behind: owe.filter((s) => isBehind(s.status)).length,
        cantMeet: are("cant-meet"),
        notStarted: are("not-started"),
        average:
          r.kind === "percentage"
            ? averageAttendance(report.members, r.requirementId)
            : null,
      };
    }),
    members: {
      owing: members.behind + members.onPace + members.met + members.notStarted,
      ...members,
    },
  };
}
