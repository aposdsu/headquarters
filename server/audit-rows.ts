import { formatChapterTime } from "./chapter-time.ts";
import {
  ROLE_LABELS,
  typeLabel,
  VERB_LABELS,
  withoutActor,
} from "./audit-kinds.ts";
import type { AuditEntry } from "./audit-log.ts";

// An audit entry in words, as the table, the entry panel and the CSV file
// show it. Times are in the chapter's zone, never the device's: the log is
// the chapter's record.

/** What an entry's Before and After say when the value was never kept. */
export const NOT_KEPT = "Not kept, to protect it";

/** The time as a column shows it: "Mar 15, 9:12 AM", with the year if it isn't this one. */
export function shortTime(at: Date, timeZone: string, today: Date): string {
  const sameYear =
    formatChapterTime(at, timeZone, "yyyy") ===
    formatChapterTime(today, timeZone, "yyyy");
  return formatChapterTime(
    at,
    timeZone,
    sameYear ? "MMM d, h:mm a" : "MMM d, yyyy, h:mm a",
  );
}

/** The time in full, with seconds and its zone: "Mar 15, 2027, 9:12:04 AM PDT". */
export function fullTime(at: Date, timeZone: string): string {
  const zone =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  return `${formatChapterTime(at, timeZone, "MMM d, yyyy, h:mm:ss a")} ${zone}`;
}

export type AuditWords = {
  id: string;
  person: string;
  role: string;
  /** Blank on an entry from before the verb was kept. */
  action: string;
  type: string;
  record: string;
  field: string;
  /** Blank when there's no value, or it was never kept. */
  before: string;
  after: string;
  withheld: boolean;
  /** The sentence it was recorded with. */
  summary: string;
};

export function auditWords(e: AuditEntry): AuditWords {
  return {
    id: e.id,
    person: e.person,
    role: e.actorRole ? ROLE_LABELS[e.actorRole] : "",
    action: e.verb ? VERB_LABELS[e.verb] : "",
    type: typeLabel(e),
    record: e.recordName,
    field: e.field ?? "",
    before: e.before ?? "",
    after: e.after ?? "",
    withheld: e.withheld,
    summary: withoutActor(e.summary),
  };
}

/** The time as the CSV holds it: "2027-03-15T09:12:08-07:00", in the chapter's zone. */
export function csvTime(at: Date, timeZone: string): string {
  return formatChapterTime(at, timeZone, "yyyy-MM-dd'T'HH:mm:ssxxx");
}

/** What an entry's title says: "Changed Uploads: Document size", or its sentence. */
export function entryTitle(w: AuditWords, legacy: boolean): string {
  if (legacy || !w.action) return w.summary.replace(/\.$/, "");
  return `${w.action} ${w.record}${w.field ? `: ${w.field}` : ""}`;
}

/** The CSV file: every column, the title, the entry ID, and the time in full. */
export function auditCsvRows(
  entries: readonly AuditEntry[],
  timeZone: string,
): string[][] {
  return [
    [
      "Time",
      "Person",
      "Role",
      "Action",
      "Type",
      "Record",
      "Field",
      "Before",
      "After",
      "Summary",
      "Entry ID",
    ],
    ...entries.map((e) => {
      const w = auditWords(e);
      return [
        csvTime(e.at, timeZone),
        w.person,
        w.role,
        w.action,
        w.type,
        w.record,
        w.field,
        w.withheld ? NOT_KEPT : w.before,
        w.withheld ? NOT_KEPT : w.after,
        entryTitle(w, e.verb === null),
        w.id,
      ];
    }),
  ];
}
