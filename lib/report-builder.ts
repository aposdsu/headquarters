// A custom report: one kind of thing, the columns and filters an officer
// picked, and how its rows filter, sort and total. The screen and the CSV file
// share these, so a download holds what the table shows, less any column that
// stays on screen.
//
// Plain functions with no server imports: the report view runs them in the
// browser.

import {
  CONDITIONS,
  conditionsFor,
  rowIsOn,
} from "../server/members/table-view.ts";

export const SUBJECTS = [
  "members",
  "credit",
  "events",
  "attendance",
  "money",
] as const;
export type Subject = (typeof SUBJECTS)[number];

export const SUBJECT_LABELS: Record<Subject, string> = {
  members: "Members",
  credit: "Credit",
  events: "Events",
  attendance: "Attendance",
  money: "Money",
};

/** What the preview says when a report of each kind has no rows and no filters. */
export const EMPTY_PREVIEW: Record<Subject, string> = {
  members: "No members yet.",
  credit: "No credit has been added yet.",
  events: "No events yet.",
  attendance: "No attendance has been recorded yet.",
  money: "Nothing has been charged or paid yet.",
};

/** The columns a new report of each kind starts with. */
export const DEFAULT_COLUMNS: Record<Subject, string[]> = {
  members: ["name"],
  credit: ["member", "requirement", "hours", "count"],
  events: ["event", "date", "attended"],
  attendance: ["member", "event", "mark"],
  money: ["member", "owes"],
};

/**
 * The ready-made reports that open in the report view. A column its viewer may
 * not see is left out; no columns means every one they may see.
 */
export const READY_MADE = {
  "who-owes-what": {
    name: "Balances",
    subject: "money",
    columns: ["member", "owes", "next-due", "dues", "fees"],
    // Only those who still owe.
    filters: [{ column: "owes", condition: "isnt", value: "$0.00" }],
  },
  "member-details": {
    name: "Member details",
    subject: "members",
    columns: [],
    filters: [],
  },
} satisfies Record<
  string,
  { name: string; subject: Subject; columns: string[]; filters: FilterRow[] }
>;
export type ReadyMadeKey = keyof typeof READY_MADE;

export type ColumnType = "text" | "number" | "date";
export type ReportColumn = {
  key: string;
  label: string;
  type: ColumnType;
  /** Never in a downloaded file, which can be forwarded to anyone. */
  screenOnly?: boolean;
};

export type Cell = {
  text: string;
  /** What it sorts by; null when empty. A date is "YYYY-MM-DD". */
  sort: string | number | null;
  href?: string;
};
export type ReportRow = { id: string; cells: Record<string, Cell> };

/** Everything a viewer may see of one kind of thing in one term. */
export type ReportData = { columns: ReportColumn[]; rows: ReportRow[] };

export type FilterRow = { column: string; condition: string; value: string };

export type View = "table" | "bar" | "line";

/** What a chart plots: a number column, for each of another column. */
export type Chart = {
  shows: string;
  forEach: string;
  /** A line's dates: by week or by month. */
  by?: "week" | "month";
};

export type Definition = {
  subject: Subject;
  /** "current", "all", or a term's id. */
  term: string;
  columns: string[];
  filters: { rows: FilterRow[] };
  view: View;
  chart?: Chart;
};

export const CONDITION_KEYS = Object.keys(CONDITIONS) as [
  keyof typeof CONDITIONS,
  ...(keyof typeof CONDITIONS)[],
];

export const conditionsOf = (type: ColumnType) =>
  conditionsFor(type === "date" ? "date" : "text");

export const cellOf = (row: ReportRow, key: string): Cell =>
  row.cells[key] ?? { text: "", sort: null };

const DAY = 24 * 60 * 60 * 1000;

function matches(
  cell: Cell,
  { condition, value }: FilterRow,
  now: number,
): boolean {
  if (condition === "empty") return !cell.text;
  if (condition === "not-empty") return !!cell.text;
  const text = cell.text.toLowerCase();
  const wanted = value.toLowerCase();
  if (condition === "contains") return text.includes(wanted);
  if (condition === "is") return text === wanted;
  if (condition === "isnt") return text !== wanted;
  const day = typeof cell.sort === "string" ? cell.sort : "";
  if (!day) return false;
  if (condition === "last-30") return now - Date.parse(day) <= 30 * DAY;
  return condition === "before" ? day < value : day > value;
}

/** The rows every filter keeps. A filter still being built keeps them all. */
export function filterRows(
  data: ReportData,
  filters: Definition["filters"],
  now: number,
): ReportRow[] {
  const known = new Set(data.columns.map((c) => c.key));
  const on = filters.rows.filter((r) => rowIsOn(r) && known.has(r.column));
  return data.rows.filter((row) =>
    on.every((f) => matches(cellOf(row, f.column), f, now)),
  );
}

export type Sort = { key: string; up: boolean };

/** Sorted by one column; empty cells stay last whichever way. */
export function sortRows(rows: ReportRow[], sort: Sort | null): ReportRow[] {
  if (!sort) return rows;
  return [...rows].sort((a, b) => {
    const x = cellOf(a, sort.key).sort;
    const y = cellOf(b, sort.key).sort;
    if (x === null || y === null) {
      return Number(x === null) - Number(y === null);
    }
    const order =
      typeof x === "number" ? x - (y as number) : x.localeCompare(y as string);
    return sort.up ? order : -order;
  });
}

/** The definition without what this data doesn't offer the viewer. */
export function offered(definition: Definition, data: ReportData): Definition {
  const known = new Set(data.columns.map((c) => c.key));
  const { chart } = definition;
  return {
    ...definition,
    chart:
      chart && known.has(chart.shows) && known.has(chart.forEach)
        ? chart
        : undefined,
    columns: definition.columns.filter((k) => known.has(k)),
    filters: {
      rows: definition.filters.rows.filter(
        (r) => !r.column || known.has(r.column),
      ),
    },
  };
}
