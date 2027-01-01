// What the attendance across events report shows, in one place so the screen
// and the CSV file say the same thing.

export type AttendanceMark = "attended" | "missed" | "excused";

export const MARK_WORDS: Record<AttendanceMark, string> = {
  attended: "Attended",
  missed: "Didn't attend",
  excused: "Excused",
};

export type AttendanceEvent = {
  id: string;
  title: string;
  /** The day it starts in the chapter, "YYYY-MM-DD". */
  day: string;
};

export type AttendanceRow = {
  memberId: string;
  name: string;
  initials: string;
  /** A link to their photo, or null for their initials. */
  photoUrl: string | null;
  /** False once their account is deleted: the name stays, as plain text. */
  hasProfile: boolean;
  /** Keyed by event id; no entry means they never signed up for it. */
  marks: Record<string, AttendanceMark>;
  attended: number;
  /** Attended and didn't attend; an excused event counts in neither. */
  expected: number;
};

export type AttendanceReport = {
  /** Newest first. */
  events: AttendanceEvent[];
  /** By name. */
  rows: AttendanceRow[];
};

/** A requirement's name as the address and the file name spell it. */
export const slugOf = (name: string) =>
  name.trim().toLowerCase().replace(/\W+/g, "-");

/** "214 of 262": attended out of expected. */
export const outOf = (attended: number, expected: number) =>
  `${attended.toLocaleString("en-US")} of ${expected.toLocaleString("en-US")}`;

/** The Total row: everyone's figure, then each event's. */
export function attendanceTotals({ events, rows }: AttendanceReport) {
  const sum = (pick: (row: AttendanceRow) => number) =>
    rows.reduce((n, row) => n + pick(row), 0);
  const count = (eventId: string, ...marks: AttendanceMark[]) =>
    rows.filter((row) => {
      const mark = row.marks[eventId];
      return mark !== undefined && marks.includes(mark);
    }).length;
  return {
    all: outOf(
      sum((row) => row.attended),
      sum((row) => row.expected),
    ),
    events: events.map((e) =>
      outOf(count(e.id, "attended"), count(e.id, "attended", "missed")),
    ),
  };
}
