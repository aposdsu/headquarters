// The officer table's columns, filters, sorting and edits. Plain functions
// with no server imports: the table runs them in the browser.

import { formatPhone, phoneMatches } from "../../lib/phone.ts";

export type ColumnType =
  "text" | "email" | "choice" | "positions" | "date" | "birthday" | "instant";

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
  }[];
  /** The order a select lists the choices in, when it isn't the sort order. */
  editOptions?: { value: string; label: string }[];
  editable: boolean;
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
  /** What "Graduate…" needs, or null when it isn't offered. */
  graduation: Graduation | null;
};

export type Graduation = {
  /** Status ids in the graduation order. */
  order: string[];
  /** Every status, for the names. */
  types: { id: string; name: string; pluralName: string }[];
  /** The current term, then the later ones. */
  terms: { id: string; name: string }[];
  /** Status ids recorded in those terms, by term and then member. */
  statuses: Record<string, Record<string, string>>;
  /** First names of who holds a position in those terms, by term and member. */
  holders: Record<string, Record<string, string>>;
  /** Whether the viewer can set the graduation order. */
  canSetOrder: boolean;
};

export type GraduationStep = {
  /** The status they have going into the term, or null for none. */
  from: string | null;
  /** The next one in the order, or null when they can't be graduated. */
  to: string | null;
};

export type GraduationRow = GraduationStep & {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
};

/**
 * One member's step along the order for a term. A term with no status
 * recorded yet starts from the latest one recorded before it, back to the
 * current term.
 */
export function graduationStep(
  { order, terms, statuses }: Pick<Graduation, "order" | "terms" | "statuses">,
  memberId: string,
  termId: string,
): GraduationStep {
  let from: string | null = null;
  for (const term of terms) {
    from = statuses[term.id]?.[memberId] ?? from;
    if (term.id === termId) break;
  }
  const at = from === null ? -1 : order.indexOf(from);
  return { from, to: at < 0 ? null : (order[at + 1] ?? null) };
}

/** Each member's step for a term, those who can't be graduated last. */
export function graduationRows(
  members: readonly TableMember[],
  graduation: Graduation,
  termId: string,
): GraduationRow[] {
  return members
    .map(({ id, name, initials, photoUrl }) => ({
      id,
      name,
      initials,
      photoUrl,
      ...graduationStep(graduation, id, termId),
    }))
    .sort((a, b) => Number(!a.to) - Number(!b.to));
}

export type GraduationMove = {
  /** The status these people leave. */
  from: string;
  heading: string;
  rows: GraduationRow[];
};

/** The people who move, a group for each step in the order. */
export function graduationMoves(
  rows: readonly GraduationRow[],
  { order, types }: Pick<Graduation, "order" | "types">,
): GraduationMove[] {
  const typeOf = (id: string) => types.find((t) => t.id === id)!;
  return order.flatMap((from, i) => {
    const group = rows.filter((r) => r.to && r.from === from);
    if (!group.length) return [];
    const { name, pluralName } = typeOf(from);
    const to = typeOf(order[i + 1]!).name;
    const heading =
      group.length === 1
        ? `1 ${name} becomes ${to}`
        : `${group.length} ${pluralName} become ${to}`;
    return { from, heading, rows: group };
  });
}

/** Why someone can't be graduated. */
export function stayReason(
  { from }: Pick<GraduationRow, "from">,
  { order, types }: Pick<Graduation, "order" | "types">,
  termName: string,
): string {
  const type = types.find((t) => t.id === from);
  if (!type) return `No status in ${termName}`;
  return order.includes(type.id)
    ? `${type.name}, the last status in the order`
    : `${type.name}, not in the graduation order`;
}

/** "Ana", "Ana and Ben" or "Ana, Ben and Cam". */
const listed = (items: readonly string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * A different status already recorded for someone in a term after this one,
 * which graduating leaves alone; null when there's none.
 */
export function laterStatus(
  { id, to }: Pick<GraduationRow, "id" | "to">,
  { terms, types, statuses }: Pick<Graduation, "terms" | "types" | "statuses">,
  termId: string,
): string | null {
  let said: string | undefined;
  const later = terms
    .slice(terms.findIndex((t) => t.id === termId) + 1)
    .flatMap((term) => {
      const status = statuses[term.id]?.[id];
      const type = status !== to && types.find((t) => t.id === status);
      if (!type) return [];
      // The same status again is named once: "Active for Fall and Spring".
      const words =
        type.id === said ? term.name : `${type.name} for ${term.name}`;
      said = type.id;
      return words;
    });
  return later.length
    ? `Already set to ${listed(later)}, which this doesn't change.`
    : null;
}

/** Why people an officer tried to graduate were left as they are. */
export type GraduationSkips = {
  /** Their status was no longer the one shown. */
  statusChanged: number;
  /** Their status was, but the order no longer led to the step shown. */
  orderChanged: number;
};

/** What the officer is told once it's saved. */
export function graduatedMessage(
  moved: number,
  { statusChanged, orderChanged }: GraduationSkips,
): string {
  if (!moved) {
    if (!orderChanged) {
      return "Nobody graduated. Their statuses had already changed.";
    }
    const why = statusChanged
      ? "Their statuses or the graduation order had changed."
      : "The graduation order has changed.";
    return `Nobody graduated. ${why} Select them again to see who moves where.`;
  }
  const statuses = (n: number) =>
    n === 1 ? "1 person's status" : `${n} people's statuses`;
  const said = [`Graduated ${moved === 1 ? "1 member" : `${moved} members`}.`];
  if (statusChanged) {
    said.push(
      `${statuses(statusChanged)} had already changed, so HQ left ${statusChanged === 1 ? "it" : "them"} alone.`,
    );
  }
  if (orderChanged) {
    said.push(
      `The graduation order has changed, so HQ left ${statuses(orderChanged)} alone.`,
    );
  }
  return said.join(" ");
}

/** Who keeps a position, from first names; "" for nobody. */
export function keepPositions(names: readonly string[]): string {
  if (!names.length) return "";
  if (names.length === 1) return `${names[0]} keeps their position.`;
  const shown =
    names.length > 3
      ? [...names.slice(0, 2), `${names.length - 2} others`]
      : names;
  return `${listed(shown)} keep their positions.`;
}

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
};

export const NO_FILTER: Filter = {
  status: [],
  position: [],
  pnmClass: [],
  signedIn: "",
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

/** What a value picked for a column reads, with a position as its choice says it. */
export function pickedValue(c: Column, value: string): string {
  if (c.type === "choice" || c.type === "positions") {
    return optionLabel(c, value);
  }
  if (c.type === "birthday") {
    const [month, day] = value.split("-").map(Number);
    return `${MONTHS[month! - 1]} ${day}`;
  }
  return value;
}

/** What a cell reads; "" when empty. */
export function shownValue(m: TableMember, c: Column): string {
  const raw = rawValue(m, c.id);
  if (!raw) return "";
  if (c.type === "positions") {
    return raw
      .split(",")
      .map((id) => {
        const option = c.options?.find((o) => o.value === id);
        return option?.cell ?? option?.label ?? id;
      })
      .sort()
      .join(", ");
  }
  if (c.type === "instant") return m.lastSignedIn ?? "";
  return pickedValue(c, raw);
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
  if (c.type === "positions") return shownValue(m, c);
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
  } = { memberId };
  for (const [id, value] of Object.entries(cells)) {
    if (id === "status") row.status = value;
    else if (id === "email") row.email = value;
    else if (id === "position") {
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
