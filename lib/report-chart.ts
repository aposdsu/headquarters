// What a custom report's chart plots, worked out from the rows the table
// shows: which columns it may use, a bar per row, or a line's totals by week
// or month.

import { formatDuration } from "./duration.ts";
import { money } from "./money.ts";
import {
  cellOf,
  type Chart,
  type ReportColumn,
  type ReportRow,
  type View,
} from "./report-builder.ts";
import { addDays, shortDate } from "./term-dates.ts";

const MONEY_KEYS = ["owes", "dues", "fees"];

/** A number column's figure, written as its cells are. */
export function written(key: string, n: number) {
  if (key === "hours") return formatDuration(n);
  if (MONEY_KEYS.includes(key)) return money(n);
  return n.toLocaleString("en-US");
}

/** Minutes are drawn as hours and cents as dollars, for round axis values. */
export const perUnit = (key: string) =>
  key === "hours" ? 60 : MONEY_KEYS.includes(key) ? 100 : 1;

/** The columns a chart can use, out of the ones the report shows. */
export function chartColumns(columns: ReportColumn[]) {
  const of = (type: ReportColumn["type"]) =>
    columns.filter((c) => c.type === type);
  return { numbers: of("number"), texts: of("text"), dates: of("date") };
}

export type ChartChoice = {
  view: "bar" | "line";
  shows: ReportColumn;
  forEach: ReportColumn;
  by: "week" | "month";
};

/**
 * The chart to draw: the saved columns while the report still shows them, else
 * the first that fit. Null for the table.
 */
export function chartChoice(
  view: View,
  chart: Chart | undefined,
  columns: ReportColumn[],
): ChartChoice | null {
  if (view === "table") return null;
  const { numbers, texts, dates } = chartColumns(columns);
  const across = view === "bar" ? texts : dates;
  const shows = numbers.find((c) => c.key === chart?.shows) ?? numbers[0];
  const forEach = across.find((c) => c.key === chart?.forEach) ?? across[0];
  if (!shows || !forEach) return null;
  return { view, shows, forEach, by: chart?.by ?? "week" };
}

type Period = "week" | "month";

/** How "For each" names a line's dates; "Date" alone would add nothing. */
export function periodLabel(column: ReportColumn, by: Period) {
  const period = by === "week" ? "Week" : "Month";
  return column.key === "date" ? period : `${period} (${column.label})`;
}

export type Point = {
  id: string;
  label: string;
  /** A week's first day, all that fits under the line. */
  tick?: string;
  value: number;
};

const DAY = 24 * 60 * 60 * 1000;
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The first day of the week (Sunday) or month a date is in. */
function startOf(date: string, by: Period) {
  if (by === "month") return `${date.slice(0, 7)}-01`;
  const at = Date.parse(date.slice(0, 10));
  return iso(at - new Date(at).getUTCDay() * DAY);
}

function next(start: string, by: Period) {
  if (by === "week") return iso(Date.parse(start) + 7 * DAY);
  const at = new Date(start);
  at.setUTCMonth(at.getUTCMonth() + 1);
  return iso(at.getTime());
}

/** "Mar 7 – 13", "Mar 28 – Apr 3", or with its year, "Jan 3 – 9, 2027". */
function weekLabel(sunday: string, withYear: boolean) {
  const saturday = addDays(sunday, 6);
  const [first, firstYear] = shortDate(sunday).split(", ");
  const [last, lastYear] = shortDate(saturday).split(", ");
  const end =
    sunday.slice(0, 7) === saturday.slice(0, 7) ? last!.split(" ")[1] : last;
  if (!withYear) return `${first} – ${end}`;
  return firstYear === lastYear
    ? `${first} – ${end}, ${lastYear}`
    : `${first}, ${firstYear} – ${last}, ${lastYear}`;
}

const number = (row: ReportRow, key: string) =>
  Number(cellOf(row, key).sort ?? 0);

/** Bars: a row each, largest first. */
function bars(rows: ReportRow[], { shows, forEach }: ChartChoice): Point[] {
  return rows
    .map((row) => ({
      id: row.id,
      label: cellOf(row, forEach.key).text,
      value: number(row, shows.key),
    }))
    .sort((a, b) => b.value - a.value);
}

/**
 * A line: the total of each week or month from the first with a row to the
 * last, those with none at 0.
 */
function periods(
  rows: ReportRow[],
  { shows, forEach, by }: ChartChoice,
): Point[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const date = cellOf(row, forEach.key).sort;
    if (typeof date !== "string" || !date) continue;
    const start = startOf(date, by);
    totals.set(start, (totals.get(start) ?? 0) + number(row, shows.key));
  }
  const starts = [...totals.keys()].sort();
  const first = starts[0];
  const last = starts.at(-1);
  if (!first || !last) return [];
  const oneYear = first.slice(0, 4) === last.slice(0, 4);
  const points: Point[] = [];
  for (let at = first; at <= last; at = next(at, by)) {
    const value = totals.get(at) ?? 0;
    const day = shortDate(at);
    if (by === "week") {
      const tick = oneYear ? day.split(", ")[0]! : day;
      points.push({ id: at, label: weekLabel(at, !oneYear), tick, value });
    } else {
      const month = day.split(" ")[0]!;
      const label = oneYear ? month : `${month} ${at.slice(0, 4)}`;
      points.push({ id: at, label, value });
    }
  }
  return points;
}

export const points = (rows: ReportRow[], choice: ChartChoice) =>
  choice.view === "bar" ? bars(rows, choice) : periods(rows, choice);

/** What the chart shows, for those who can't see it. */
export function chartName(list: Point[], choice: ChartChoice) {
  const { view, forEach, by } = choice;
  const bar = view === "bar";
  const what = bar ? forEach.label.toLowerCase() : by;
  const across = bar ? what : periodLabel(forEach, by).replace(/^\w+/, by);
  const name = `${choice.shows.label} by ${across}`;
  const top = list.reduce<Point | undefined>(
    (best, p) => (best && best.value >= p.value ? best : p),
    undefined,
  );
  if (!top) return name;
  const count = `${list.length.toLocaleString("en-US")} ${what}${list.length === 1 ? "" : "s"}`;
  return `${name}, ${count}, highest ${top.label}, ${written(choice.shows.key, top.value)}`;
}
