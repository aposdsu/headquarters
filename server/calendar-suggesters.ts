import { eq, inArray, or, type SQL } from "drizzle-orm";
import { canSeeCalendar, typesInOrder } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { listCalendars } from "./calendars.ts";
import type { Database } from "./db/index.ts";
import { calendarSuggesters } from "./db/schema.ts";
import { loadChoices, type Choice } from "./features/switches.ts";
import { canEditCalendar, type Access } from "./permissions/check.ts";

// Who can suggest events on a calendar: whole kinds of member (an account
// type, a group or a position), never single people. While suggesting is off
// nobody can, and each calendar keeps its list for when it's back on.

export type SuggesterKind = "account-type" | "group" | "position";

export type CalendarSuggester = {
  kind: SuggesterKind;
  id: string;
  name: string;
  /** "Account type · 63 members", "Group · 8 members" or "Position · Sam Ortiz". */
  line: string;
  /** "Includes Half actives and Leave of absence": the types that build on an account type. */
  includes?: string;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The account types, groups and positions that can be chosen, in the picker's order. */
export type SuggesterChoice = Omit<Choice, "kind"> & {
  kind: SuggesterKind;
  line: string;
  includes?: string;
};

export async function loadSuggesterChoices(
  db: Database,
): Promise<SuggesterChoice[]> {
  const { choices } = await loadChoices(db);
  const types = await typesInOrder(db);
  const reachOf = new Map(choices.map((c) => [c.id, c.reach]));
  /** A type reaches its own members and those of every type that builds on it. */
  const building = (id: string) =>
    types.filter((t) => !t.deleted && t.chain.includes(id));
  return choices.flatMap((c): SuggesterChoice[] => {
    if (c.kind === "member") return [];
    const kind = c.kind as SuggesterKind;
    if (kind === "position") {
      return [
        {
          ...c,
          kind,
          line: `Position · ${c.detail.split(" · ").slice(1).join(" · ")}`,
        },
      ];
    }
    if (kind === "group") {
      return [
        { ...c, kind, line: `Group · ${plural(c.reach.length, "member")}` },
      ];
    }
    const included = building(c.id);
    const members = new Set([
      ...c.reach,
      ...included.flatMap((t) => reachOf.get(t.id) ?? []),
    ]);
    return [
      {
        ...c,
        kind,
        line: `Account type · ${plural(members.size, "member")}`,
        includes: included.length
          ? `Includes ${list(included.map((t) => t.name))}`
          : undefined,
      },
    ];
  });
}

/** "A, B and C". */
function list(names: string[]): string {
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : (names[0] ?? "");
}

/** A calendar's suggesters, account types first, then groups, then positions. */
export async function listCalendarSuggesters(
  db: Database,
  calendarId: string,
): Promise<CalendarSuggester[]> {
  const rows = await db
    .select()
    .from(calendarSuggesters)
    .where(eq(calendarSuggesters.calendarId, calendarId));
  const wanted = new Set(
    rows.flatMap((r) => [r.accountTypeId, r.groupId, r.positionId]),
  );
  const found = (await loadSuggesterChoices(db)).filter((c) =>
    wanted.has(c.id),
  );
  const order: SuggesterKind[] = ["account-type", "group", "position"];
  return found
    .map((c) => ({
      kind: c.kind,
      id: c.id,
      name: c.name,
      line: c.line,
      includes: c.includes,
    }))
    .sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        a.name.localeCompare(b.name),
    );
}

/** Whether the chapter lets members suggest events at all. */
export async function suggestingOn(db: Database): Promise<boolean> {
  return (await getChapterSettings(db)).suggestingEvents;
}

/** The SQL that matches a suggester row reaching this member. */
function reaching(access: Access): SQL | undefined {
  return or(
    access.accountTypeIds.length
      ? inArray(calendarSuggesters.accountTypeId, access.accountTypeIds)
      : undefined,
    access.groupIds.length
      ? inArray(calendarSuggesters.groupId, access.groupIds)
      : undefined,
    access.positionIds.length
      ? inArray(calendarSuggesters.positionId, access.positionIds)
      : undefined,
  );
}

/**
 * The calendars this member can suggest events on: suggesting is on, one of
 * its suggesters reaches them, they can see it and they can't edit it (an
 * editor just creates the event).
 */
export async function suggestableCalendarIds(
  db: Database,
  access: Access,
): Promise<Set<string>> {
  if (!(await suggestingOn(db))) return new Set();
  const reach = reaching(access);
  if (!reach) return new Set();
  const rows = await db
    .select({ calendarId: calendarSuggesters.calendarId })
    .from(calendarSuggesters)
    .where(reach);
  const mine = new Set(rows.map((r) => r.calendarId));
  if (mine.size === 0) return mine;
  const summaries = await listCalendars(db);
  return new Set(
    summaries
      .filter(
        (c) =>
          mine.has(c.id) &&
          !c.subscribed &&
          canSeeCalendar(access, c) &&
          !canEditCalendar(access, c.id),
      )
      .map((c) => c.id),
  );
}

/** Whether they can suggest an event on this calendar. */
export async function canSuggestOn(
  db: Database,
  access: Access,
  calendarId: string | null,
): Promise<boolean> {
  return (
    calendarId !== null &&
    (await suggestableCalendarIds(db, access)).has(calendarId)
  );
}
