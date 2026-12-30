// The officer table's columns, filters, sorting and edits. Plain functions
// with no server imports: the table runs them in the browser.

import { z } from "zod";
import {
  formatPhone,
  PHONE_REFUSED,
  phoneMatches,
  readPhone,
} from "../../lib/phone.ts";

export type ColumnType =
  | "text"
  | "paragraph"
  | "email"
  | "choice"
  | "positions"
  /** Members: someone's bigs or littles. */
  | "names"
  | "date"
  | "birthday"
  | "instant";

export type Column = {
  id: string;
  label: string;
  type: ColumnType;
  /** For choices and positions, in the order they sort. */
  options?: {
    value: string;
    label: string;
    /** What a cell reads, where that isn't `label`: a position beside its holder is their title. */
    cell?: string;
    /** A member who's a PNM, for the order names are suggested in. */
    pnm?: boolean;
  }[];
  editable: boolean;
  /** How wide it starts, in pixels, padding included. */
  width?: number;
  /** Why it can't be edited, where the officer is told. */
  lock?: string;
  /** For positions: the term is running, so HQ keeps when each one was held. */
  keepsDates?: boolean;
  /** The profile field whose answer this column is. */
  fieldId?: string;
};

export type TableMember = {
  id: string;
  name: string;
  /** The first name everyone sees. */
  firstName: string;
  initials: string;
  pronouns: string | null;
  photoUrl: string | null;
  /** By column id; null when there's none or the viewer may not see it. */
  values: Record<string, string | null>;
  positionIds: string[];
  /** Whether the officer may change this member's email. */
  emailEditable: boolean;
  /** Why this member's email can't be changed, in a column that otherwise can. */
  emailLock?: string;
  /** A new sign-in address waits for its link to be opened. */
  emailWaiting?: boolean;
  /** No address at all, for someone who can add one. */
  noEmail?: boolean;
  bounced: boolean;
  /**
   * The day it first bounced ("Mar 13"), when the officer can mark the email
   * as working.
   */
  bouncedOn: string | null;
  /**
   * The ids of the fields the chapter asks for that they haven't filled in;
   * absent when the officer may not see who is missing what.
   */
  missing?: string[];
  /** "Mar 12", or null for never. */
  lastSignedIn: string | null;
};

export type Filter = {
  status: string[];
  position: string[];
  pnmClass: string[];
  signedIn: "" | "7" | "30" | "not-30" | "never";
  noEmail: boolean;
  bounces: boolean;
  twoStepOff: boolean;
  rows: { column: string; condition: string; value: string }[];
};

/**
 * What a link from Reports narrows the table to, on top of the filters: they
 * aren't in the filter panel, and a saved filter never holds them.
 */
export type LinkFilter = {
  /** Missing a field the chapter asks for: "any", or that field's id. */
  missing?: string;
  /** The status whose fields aren't looked at. */
  notStatus?: string;
};

export type OfficerTable = {
  columns: Column[];
  /** By shown name, which is how the Name column sorts. */
  members: TableMember[];
  /** The officer's columns after Name, in order. */
  chosen: string[];
  /** The widths the officer gave columns, by id; null until they resize one. */
  widths: Record<string, number> | null;
  /** Whether the officer can give a member with no email one. */
  canAddEmails: boolean;
  rowsPerPage: string;
  /** Whether the officer may save the filter they've built, and use saved ones. */
  canSaveFilters: boolean;
  /** The officer's own saved filters, by name. */
  filters: { id: string; name: string; filter: Filter }[];
  termName: string | null;
  /**
   * For `LinkFilter`: the fields the chapter asks every member for, and the
   * status Reports leaves out. Null when the officer may not see who is
   * missing what.
   */
  missingFields: {
    asked: { id: string; name: string }[];
    leftOutStatusId: string | null;
  } | null;
};

export const STARTING_COLUMNS = [
  "status",
  "position",
  "pnm-class",
  "email",
  "phone",
  "last-signed-in",
];

export const NAME_COLUMN: Column = {
  id: "name",
  label: "Name",
  type: "text",
  editable: false,
  width: 222,
};

export const NO_FILTER: Filter = {
  status: [],
  position: [],
  pnmClass: [],
  signedIn: "",
  noEmail: false,
  bounces: false,
  twoStepOff: false,
  rows: [],
};

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A member's value in a column, as the string an edit starts from. */
export function rawValue(m: TableMember, column: string): string {
  if (column === "name") return m.name;
  if (column === "position") return [...m.positionIds].sort().join(",");
  return m.values[column] ?? "";
}

const optionLabel = (c: Column, value: string) =>
  c.options?.find((o) => o.value === value)?.label ?? value;

/** A birthday's parts, either of them "" while it isn't chosen. */
export function birthdayParts(value: string) {
  const [month = "", day = ""] = value.split("-");
  return { month, day };
}

/** What a value picked for a column reads, with a position as its choice says it. */
export function pickedValue(c: Column, value: string): string {
  if (c.type === "choice" || c.type === "positions") {
    return optionLabel(c, value);
  }
  if (c.type === "birthday") {
    const { month, day } = birthdayParts(value);
    return `${MONTHS[Number(month) - 1] ?? ""} ${Number(day) || ""}`.trim();
  }
  if (c.type === "names") return namesShown(c, value).join(", ");
  return value;
}

/** What a cell reads; "" when empty. */
export function shownValue(m: TableMember, c: Column): string {
  return shownAs(m, c, rawValue(m, c.id));
}

/** What a cell reads holding this value, which may not be saved yet. */
export function shownAs(m: TableMember, c: Column, raw: string): string {
  if (!raw) return "";
  if (c.type === "positions" || c.type === "names") {
    return valuesShown(c, raw).join(", ");
  }
  if (c.type === "instant") return m.lastSignedIn ?? "";
  return pickedValue(c, raw);
}

/** Each of a cell's several values as it reads, in the order shown. */
export function valuesShown(c: Column, raw: string): string[] {
  if (c.type === "names") return namesShown(c, raw);
  return readPositions(raw)
    .held.map((id) => {
      const option = c.options?.find((o) => o.value === id);
      return option?.cell ?? option?.label ?? id;
    })
    .sort();
}

function namesShown(c: Column, raw: string): string[] {
  return readNames(raw)
    .map(({ memberId, official }) => {
      const name = optionLabel(c, memberId);
      return official ? name : `${name} (unofficial)`;
    })
    .sort((a, b) => a.localeCompare(b));
}

// A names cell holds member ids, with this before an unofficial one.
const UNOFFICIAL = "~";

export type NamedLink = { memberId: string; official: boolean };

export function readNames(cell: string): NamedLink[] {
  return (cell ? cell.split(",") : []).map((part) =>
    part.startsWith(UNOFFICIAL)
      ? { memberId: part.slice(UNOFFICIAL.length), official: false }
      : { memberId: part, official: true },
  );
}

/** The cell for these, the same whatever order they're chosen in. */
export const writeNames = (links: readonly NamedLink[]) =>
  [...links]
    .sort((a, b) => a.memberId.localeCompare(b.memberId))
    .map((l) => (l.official ? "" : UNOFFICIAL) + l.memberId)
    .join(",");

/**
 * What's wrong with a value an officer chose or typed, in the words saving it
 * would refuse it with, or null. Only the server can tell the rest.
 */
export function problemWith(c: Column, value: string): string | null {
  if (c.type === "email") {
    return value.length <= 254 && z.email().safeParse(value.trim()).success
      ? null
      : "Enter an email address, like name@example.com.";
  }
  if (!value) return null;
  if (c.id === "phone") {
    if (value.length > 30) {
      return "Keep the phone number to 30 characters or fewer.";
    }
    return readPhone(value) === null ? PHONE_REFUSED : null;
  }
  if (c.type === "birthday") {
    const { month, day } = birthdayParts(value);
    if (!month || !day) return "Choose both the month and the day.";
    // 2000 was a leap year, so February 29 counts.
    const date = new Date(Date.UTC(2000, Number(month) - 1, Number(day)));
    return date.getUTCDate() === Number(day)
      ? null
      : "That month doesn't have that day. Choose another day.";
  }
  return null;
}

function sortKey(m: TableMember, c: Column): string | number | null {
  const raw = rawValue(m, c.id);
  if (!raw) return null;
  if (c.type === "choice") {
    const at = c.options?.findIndex((o) => o.value === raw) ?? -1;
    return at < 0 ? null : at;
  }
  // Newest first on the first press.
  if (c.type === "instant") return -Date.parse(raw);
  if (c.type === "positions" || c.type === "names") return shownValue(m, c);
  return raw;
}

/**
 * Sorted by one column, ties by name. Empty cells stay last whichever way.
 * `members` must already be in name order.
 */
export function sortMembers(
  members: readonly TableMember[],
  column: Column,
  direction: 1 | -1,
): TableMember[] {
  if (column.id === "name") {
    return direction === 1 ? [...members] : [...members].reverse();
  }
  const keyed = members.map((m) => ({ m, key: sortKey(m, column) }));
  keyed.sort((a, b) => {
    if (a.key === null || b.key === null) {
      return Number(a.key === null) - Number(b.key === null);
    }
    const order =
      typeof a.key === "number"
        ? a.key - (b.key as number)
        : a.key.localeCompare(b.key as string);
    return order * direction;
  });
  return keyed.map((k) => k.m);
}

export const CONDITIONS = {
  contains: "contains",
  is: "is",
  isnt: "isn't",
  empty: "is empty",
  "not-empty": "isn't empty",
  before: "before",
  after: "after",
  "last-30": "in the last 30 days",
} as const;

export function conditionsFor(type: ColumnType): (keyof typeof CONDITIONS)[] {
  if (type === "choice" || type === "positions") return ["is", "isnt"];
  if (type === "date" || type === "instant") {
    return ["before", "after", "last-30"];
  }
  return ["contains", "is", "empty", "not-empty"];
}

/** Whether a filter row has everything it needs to narrow the list. */
export const rowIsOn = (r: Filter["rows"][number]) =>
  !!r.column &&
  (["empty", "not-empty", "last-30"].includes(r.condition) || !!r.value);

const DAY = 24 * 60 * 60 * 1000;

function matchesRow(
  m: TableMember,
  c: Column,
  { condition, value }: Filter["rows"][number],
  now: number,
): boolean {
  const raw = rawValue(m, c.id);
  if (condition === "empty") return !raw;
  if (condition === "not-empty") return !!raw;
  if (condition === "is" || condition === "isnt") {
    const has =
      c.type === "positions"
        ? m.positionIds.includes(value)
        : c.type === "names"
          ? namesShown(c, raw).some(
              (n) => n.toLowerCase() === value.toLowerCase(),
            )
          : c.id === "phone"
            ? formatPhone(raw) === formatPhone(value)
            : raw.toLowerCase() === value.toLowerCase();
    return has === (condition === "is");
  }
  if (condition === "contains") {
    if (c.id === "phone" && phoneMatches(raw, value)) return true;
    return shownValue(m, c).toLowerCase().includes(value.toLowerCase());
  }
  if (!raw) return false;
  if (condition === "last-30") return now - Date.parse(raw) <= 30 * DAY;
  // Dates compare as "YYYY-MM-DD".
  return condition === "before"
    ? raw.slice(0, 10) < value
    : raw.slice(0, 10) > value;
}

/** Whether a member is among those a link from Reports opened the table on. */
export const matchesLink = (
  m: TableMember,
  { missing, notStatus }: LinkFilter,
): boolean =>
  (!missing ||
    (missing === "any"
      ? !!m.missing?.length
      : !!m.missing?.includes(missing))) &&
  (!notStatus || m.values.status !== notStatus);

/** Whether a member matches the search and every filter. */
export function matches(
  m: TableMember,
  columns: readonly Column[],
  filter: Filter,
  search: string,
  now: number,
): boolean {
  const words = search.trim().toLowerCase();
  if (
    words &&
    !(m.values.phone && phoneMatches(m.values.phone, words)) &&
    ![m.name, m.values.email, m.values.phone].some((v) =>
      v?.toLowerCase().includes(words),
    )
  ) {
    return false;
  }
  const oneOf = (chosen: string[], column: string) =>
    !chosen.length || chosen.includes(m.values[column] ?? "");
  if (!oneOf(filter.status, "status")) return false;
  if (!oneOf(filter.pnmClass, "pnm-class")) return false;
  if (
    filter.position.length &&
    !filter.position.some((id) => m.positionIds.includes(id))
  ) {
    return false;
  }
  if (filter.signedIn) {
    const at = m.values["last-signed-in"];
    const age = at ? now - Date.parse(at) : Infinity;
    const ok =
      filter.signedIn === "never"
        ? !at
        : filter.signedIn === "not-30"
          ? age > 30 * DAY
          : age <= Number(filter.signedIn) * DAY;
    if (!ok) return false;
  }
  if (filter.noEmail && !m.noEmail) return false;
  if (filter.bounces && !m.bounced) return false;
  if (filter.twoStepOff && m.values["two-step"] !== "off") return false;
  return filter.rows.filter(rowIsOn).every((r) => {
    const column =
      r.column === "name"
        ? NAME_COLUMN
        : columns.find((c) => c.id === r.column);
    // A column the officer can't see can't be filtered by.
    return !!column && matchesRow(m, column, r, now);
  });
}

/** The edited cells of each row, by member and then column. */
export type Drafts = Record<string, Record<string, string>>;

/** The drafts that differ from what's saved, in columns that can be edited. */
export function changedCells(
  drafts: Drafts,
  members: readonly TableMember[],
  columns: readonly Column[],
): Drafts {
  const editable = new Set(columns.filter((c) => c.editable).map((c) => c.id));
  const changed: Drafts = {};
  for (const m of members) {
    const cells = Object.entries(drafts[m.id] ?? {}).filter(
      ([column, value]) =>
        editable.has(column) && value !== rawValue(m, column),
    );
    if (cells.length) changed[m.id] = Object.fromEntries(cells);
  }
  return changed;
}

/**
 * The positions each member held when an officer began choosing others, by
 * member. The page can be read again while a choice waits to be saved, and what
 * it shows then isn't what the choice was made from.
 */
export type ChosenFrom = Record<string, string[]>;

/** Keeps what a member's choice is made from, the first time a cell changes. */
export const chosenFrom = (
  from: ChosenFrom,
  member: Pick<TableMember, "id" | "positionIds">,
  column: string,
): ChosenFrom =>
  column !== "position" || member.id in from
    ? from
    : { ...from, [member.id]: member.positionIds };

/**
 * After a save: a row that wasn't saved keeps what its choice was made from,
 * or, once it was refused for that, what the refusal said they hold now.
 */
export const chosenFromAfter = (
  from: ChosenFrom,
  failed: readonly { memberId: string; holds?: string[] }[],
): ChosenFrom =>
  Object.fromEntries(
    failed.flatMap((f) => {
      const next = f.holds ?? from[f.memberId];
      return next ? [[f.memberId, next]] : [];
    }),
  );

// A position cell holds the ids of the positions someone will have, and, with
// this before it, of any they come off that they were only given by mistake.
const BY_MISTAKE = "!";

/** What a position cell holds, as the positions and the ones given by mistake. */
export function readPositions(cell: string) {
  const parts = cell ? cell.split(",") : [];
  return {
    held: parts.filter((p) => !p.startsWith(BY_MISTAKE)),
    byMistake: parts
      .filter((p) => p.startsWith(BY_MISTAKE))
      .map((p) => p.slice(BY_MISTAKE.length)),
  };
}

/** The cell for these; a position they hold can't be off it by mistake too. */
export const writePositions = (held: string[], byMistake: string[] = []) =>
  [
    ...[...held].sort(),
    ...byMistake
      .filter((id) => !held.includes(id))
      .sort()
      .map((id) => BY_MISTAKE + id),
  ].join(",");

/** One row as the save action takes it, with the positions it was chosen from. */
export function toRow(
  memberId: string,
  cells: Record<string, string>,
  columns: readonly Column[],
  loadedPositionIds?: string[],
  /** As saved, to tell which bigs and littles the officer added or took off. */
  member?: TableMember,
) {
  const answers: Record<string, string | null> = {};
  const row: {
    memberId: string;
    status?: string;
    positionIds?: string[];
    loadedPositionIds?: string[];
    positionsAddedByMistake?: string[];
    email?: string;
    answers?: Record<string, string | null>;
    bigs?: { add: NamedLink[]; remove: string[] };
    littles?: { add: NamedLink[]; remove: string[] };
  } = { memberId };
  for (const [id, value] of Object.entries(cells)) {
    if (id === "status") row.status = value;
    else if (id === "email") row.email = value;
    else if (id === "bigs" || id === "littles") {
      // Only what the officer changed is sent, so a big someone else added
      // meanwhile stays.
      const before = readNames(member ? rawValue(member, id) : "");
      const after = readNames(value);
      row[id] = {
        add: after.filter(
          (a) =>
            !before.some(
              (b) => b.memberId === a.memberId && b.official === a.official,
            ),
        ),
        remove: before
          .filter((b) => !after.some((a) => a.memberId === b.memberId))
          .map((b) => b.memberId),
      };
    } else if (id === "position") {
      const { held, byMistake } = readPositions(value);
      row.positionIds = held;
      row.loadedPositionIds = loadedPositionIds;
      if (byMistake.length) row.positionsAddedByMistake = byMistake;
    } else {
      const fieldId = columns.find((c) => c.id === id)?.fieldId;
      if (fieldId) answers[fieldId] = value || null;
    }
  }
  if (Object.keys(answers).length) row.answers = answers;
  return row;
}
