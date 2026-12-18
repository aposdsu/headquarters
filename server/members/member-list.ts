import {
  MONTHS,
  NAME_COLUMN,
  shownValue,
  type Column,
  type TableMember,
} from "./table-view.ts";

// HQ's member list as a spreadsheet: what the officer table downloads, and
// what reading an edited copy back makes of each cell. The file names its
// columns by the table's headings, and the "HQ ID" column is how a row finds
// its member again, whatever else in it changed.

export const HQ_ID = "HQ ID";

/** The file's rows: the headings, then a row per member, HQ ID and Name first. */
export function memberListRows(
  members: readonly TableMember[],
  columns: readonly Column[],
): string[][] {
  return [
    [HQ_ID, NAME_COLUMN.label, ...columns.map((c) => c.label)],
    ...members.map((m) => [
      m.id,
      m.name,
      ...columns.map((c) => shownValue(m, c)),
    ]),
  ];
}

/** A heading as the file's reader compares it: no case, spacing or BOM. */
export const headingKey = (heading: string) =>
  heading
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export type ReadCell = { value: string } | { label: string; problem: string };

const MONTH_KEYS = MONTHS.map((m) => m.toLowerCase());

/** A month by its name or its first three letters, 1 to 12; 0 when it's neither. */
function monthNumber(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, "");
  const at = MONTH_KEYS.findIndex(
    (m) => m === w || (w.length >= 3 && m.startsWith(w)),
  );
  return at + 1;
}

/** Whether a month and day are a real day in a leap year. */
function realDay(month: number, day: number): boolean {
  return (
    month >= 1 &&
    month <= 12 &&
    new Date(Date.UTC(2000, month - 1, day)).getUTCDate() === day
  );
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * A birthday as the table stores it ("03-18"), from how the file or a
 * spreadsheet wrote it: "March 18", "Mar 18", "18-Mar", "3/18", "3/18/2004",
 * "2004-03-18" or "03-18". Null when it's none of those.
 */
export function readBirthday(cell: string): string | null {
  const text = cell.trim();
  let month = 0;
  let day = 0;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text))) {
    month = Number(m[2]);
    day = Number(m[3]);
  } else if ((m = /^(\d{1,2})[-/](\d{1,2})(?:[-/]\d{2,4})?$/.exec(text))) {
    month = Number(m[1]);
    day = Number(m[2]);
  } else if ((m = /^([A-Za-z]+\.?)\s+(\d{1,2})(?:,?\s+\d{4})?$/.exec(text))) {
    month = monthNumber(m[1]);
    day = Number(m[2]);
  } else if ((m = /^(\d{1,2})[-\s]([A-Za-z]+)(?:[-\s]\d{2,4})?$/.exec(text))) {
    month = monthNumber(m[2]);
    day = Number(m[1]);
  }
  return realDay(month, day) ? `${two(month)}-${two(day)}` : null;
}

/**
 * A date as profile answers store it ("2027-03-18"), from "2027-03-18",
 * "3/18/2027" or "March 18, 2027". Null when it's none of those.
 */
export function readDate(cell: string): string | null {
  const text = cell.trim();
  let year = 0;
  let month = 0;
  let day = 0;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text))) {
    [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text))) {
    [year, month, day] = [Number(m[3]), Number(m[1]), Number(m[2])];
  } else if ((m = /^([A-Za-z]+\.?)\s+(\d{1,2}),?\s+(\d{4})$/.exec(text))) {
    [year, month, day] = [Number(m[3]), monthNumber(m[1]), Number(m[2])];
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000 &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? `${year}-${two(month)}-${two(day)}`
    : null;
}

/** The option a cell names, by its label in any letter case. */
function optionFor(column: Column, cell: string) {
  const key = cell.trim().toLowerCase();
  return column.options?.find((o) => o.label.trim().toLowerCase() === key);
}

/** "A, B or C". */
const orList = (words: string[]) =>
  words.length > 1
    ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`
    : (words[0] ?? "");

/**
 * A cell as the value the table stores for its column ("" for empty), or the
 * skipped row's label and reason when it can't be.
 */
export function readCell(column: Column, cell: string): ReadCell {
  const text = cell.trim();
  if (!text) return { value: "" };
  switch (column.type) {
    case "choice": {
      const option = optionFor(column, text);
      if (option) return { value: option.value };
      if (column.id === "status") {
        const types = (column.editOptions ?? column.options ?? []).map(
          (o) => o.label,
        );
        return {
          label: "Bad status",
          problem: `“${text}” isn't a status in HQ. Use ${orList(types)}.`,
        };
      }
      return {
        label: "Bad choice",
        problem: `“${text}” isn't one of ${column.label}'s choices.`,
      };
    }
    case "birthday": {
      const value = readBirthday(text);
      return value ? { value } : badDate(text);
    }
    case "date": {
      const value = readDate(text);
      return value ? { value } : badDate(text);
    }
    default:
      return { value: text };
  }
}

const badDate = (text: string) => ({
  label: "Bad date",
  problem: `“${text}” isn't a date.`,
});
