import { MONTH_NAMES } from "../../lib/month-names.ts";
import { unguardCell } from "../csv.ts";
import { exportDate } from "./apoonline-export.ts";
import {
  NAME_COLUMN,
  shownValue,
  STARTING_COLUMNS,
  type Column,
  type TableMember,
} from "./table-view.ts";

// HQ's member list as a file: how it's written when it's downloaded, and how
// its cells are read when it's imported back. The two have to agree, or
// importing an untouched download would change something.

/** The heading of the column that finds each member again. */
export const ID_HEADING = "App ID";
/** What lists downloaded before the column was renamed call it. */
export const OLD_ID_HEADING = "HQ ID";

/** The headings and rows of a member list, App ID and Name first. */
export function memberFileRows(
  columns: readonly Column[],
  members: readonly TableMember[],
  chosen: readonly string[] = STARTING_COLUMNS,
): string[][] {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const shown = [NAME_COLUMN, ...chosen.flatMap((id) => byId.get(id) ?? [])];
  return [
    [ID_HEADING, ...shown.map((c) => c.label)],
    ...members.map((m) => [m.id, ...shown.map((c) => shownValue(m, c))]),
  ];
}

/** A cell as HQ compares it: no spreadsheet guard, one kind of line ending. */
export const cleanCell = (value: string) =>
  unguardCell(value.replace(/\r\n?/g, "\n").trim()).trim();

const monthOf = (name: string) =>
  MONTH_NAMES.findIndex((m) =>
    m.toLowerCase().startsWith(name.slice(0, 3).toLowerCase()),
  ) + 1;

/**
 * A birthday as "MM-DD", however a spreadsheet rewrote it: "March 18",
 * "18-Mar", "3/18" or "03-18". Null when it isn't a day of the year.
 */
export function readBirthday(value: string): string | null {
  let month = 0;
  let day = 0;
  let parts;
  if ((parts = /^([a-z]{3,})\.? (\d{1,2})$/i.exec(value))) {
    [month, day] = [monthOf(parts[1]!), Number(parts[2])];
  } else if ((parts = /^(\d{1,2})[- ]([a-z]{3,})$/i.exec(value))) {
    [month, day] = [monthOf(parts[2]!), Number(parts[1])];
  } else if ((parts = /^(\d{1,2})[/-](\d{1,2})$/.exec(value))) {
    [month, day] = [Number(parts[1]), Number(parts[2])];
  }
  // 2000 was a leap year, so February 29 counts.
  const date = new Date(Date.UTC(2000, month - 1, day));
  if (!month || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A date field's cell as "YYYY-MM-DD"; a spreadsheet may write it m/d/yyyy. */
export const readDate = exportDate;
