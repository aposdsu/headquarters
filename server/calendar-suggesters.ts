import { eq, inArray, or, type SQL } from "drizzle-orm";
import { canSeeCalendar } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { listCalendars } from "./calendars.ts";
import type { Database } from "./db/index.ts";
import { calendarSuggesters } from "./db/schema.ts";
import { loadChoices } from "./features/switches.ts";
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
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What a kind is called in a suggester's line. */
const KIND_WORD: Record<SuggesterKind, string> = {
  "account-type": "Account type",
  group: "Group",
  position: "Position",
};

/** The account types, groups and positions that can be chosen, in the picker's order. */
export async function loadSuggesterChoices(db: Database) {
  const { choices } = await loadChoices(db);
  return choices.flatMap((c) =>
    c.kind === "member"
      ? []
      : [
          {
            ...c,
            kind: c.kind as SuggesterKind,
            line:
              c.kind === "position"
                ? `Position · ${c.detail.split(" · ").slice(1).join(" · ")}`
                : `${KIND_WORD[c.kind]} · ${plural(c.reach.length, "member")}`,
          },
        ],
  );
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
    .map((c) => ({ kind: c.kind, id: c.id, name: c.name, line: c.line }))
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
