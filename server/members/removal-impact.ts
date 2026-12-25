import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { sharesToStop } from "../calendar-sharing.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { members, positionHolders, positions, terms } from "../db/schema.ts";
import { getAccount, storeOrdersOwed } from "../dues.ts";
import { canSeeEvent, getEvent, upcomingPlaces } from "../events.ts";
import { isOn } from "../features/check.ts";
import { can, type Access } from "../permissions/check.ts";
import { loadPositionNames } from "../position-names.ts";
import { currentTerm } from "../requirements.ts";
import { listOwnTasks } from "../tasks.ts";
import { transitionsOn } from "../transitions.ts";
import {
  addressesToStopSharing,
  whyKept,
  type KeptAddress,
} from "./addresses.ts";
import { unendedTermIds } from "./removal.ts";
import { allIn } from "../in-turn.ts";

export type RemovalImpact = {
  /** The positions they leave, with the term's name, soonest term first. */
  positions: { name: string; term: string }[];
  /**
   * The upcoming events they come off, waiting lists included, and the first
   * one the officer may see: "Beach cleanup, Sat, Mar 20".
   */
  events: { count: number; first: string | null };
  /**
   * Their open tasks, without the dues task: the money is still owed. A task
   * for an event the officer may not see is counted, with no title.
   */
  tasks: { count: number; titles: string[] };
  /**
   * What they still owe; null when that's nothing or dues are off, and
   * "hidden" for an officer who may not see money, whether or not they owe.
   */
  owedCents: number | "hidden" | null;
  /** HQ shared a calendar in Google with them, and stops. */
  losesCalendars: boolean;
  /** What else addresses of theirs are, which keeps those their calendars. */
  keepsCalendars: KeptAddress[];
};

/** What removing a member changes, as the officer asking may know it. */
export async function removalImpact(
  db: Database,
  access: Access,
  memberId: string,
): Promise<RemovalImpact> {
  const [held, upcoming, open, owedCents, sharing] = await allIn(db, [
    async () => positionsLeft(db, memberId),
    async () => eventsLeft(db, access, memberId),
    async () => openTasks(db, access, memberId),
    async () => stillOwed(db, access, memberId),
    async () => calendarSharing(db, memberId),
  ]);
  return {
    positions: held,
    events: upcoming,
    tasks: open,
    owedCents,
    ...sharing,
  };
}

async function calendarSharing(db: Database, memberId: string) {
  const [member] = await db
    .select({ id: members.id, accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member) return { losesCalendars: false, keepsCalendars: [] };
  const stops = await sharesToStop(
    db,
    await addressesToStopSharing(db, member),
  );
  return {
    losesCalendars: stops.some((s) => s.byHq),
    keepsCalendars: await whyKept(db, member),
  };
}

/** The positions they hold in terms that haven't ended. */
async function positionsLeft(db: Database, memberId: string) {
  const termIds = await unendedTermIds(db);
  if (termIds.length === 0) return [];
  const rows = await db
    .select({ id: positions.id, term: terms.name })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(terms, eq(terms.id, positionHolders.termId))
    .where(
      and(
        eq(positionHolders.memberId, memberId),
        inArray(positionHolders.termId, termIds),
        isNull(positions.deletedAt),
      ),
    )
    .orderBy(asc(terms.startsOn), asc(positions.name));
  const called = await loadPositionNames(db);
  return rows.map((r) => ({ name: called.get(r.id)!, term: r.term }));
}

async function eventsLeft(db: Database, access: Access, memberId: string) {
  const places = await upcomingPlaces(db, memberId);
  for (const place of places) {
    if (!(await maySee(db, access, place.id))) continue;
    const { timeZone } = await getChapterSettings(db);
    const day = formatChapterTime(place.startsAt, timeZone, "EEE, MMM d");
    return { count: places.length, first: `${place.title}, ${day}` };
  }
  return { count: places.length, first: null };
}

/**
 * Whether the officer could open the event. It can be for some members only,
 * so nothing here names one they couldn't.
 */
async function maySee(db: Database, access: Access, eventId: string) {
  const event = await getEvent(db, eventId);
  return event !== null && canSeeEvent(access, event);
}

async function openTasks(db: Database, access: Access, memberId: string) {
  const none = { count: 0, titles: [] };
  if (!(await isOn(db, "tasks", access))) return none;
  const term = await currentTerm(db);
  if (!term) return none;
  const { todo } = await listOwnTasks(db, memberId, {
    termId: term.id,
    transitions: await transitionsOn(db, memberId),
  });
  const open = todo.filter((t) => t.how !== "dues");
  const titles: string[] = [];
  for (const task of open) {
    // An event's task has the event's id after the kind: "close:<event id>".
    const eventId = task.event && task.id.slice(task.id.indexOf(":") + 1);
    if (eventId && !(await maySee(db, access, eventId))) continue;
    titles.push(task.title);
  }
  return { count: open.length, titles };
}

async function stillOwed(db: Database, access: Access, memberId: string) {
  if (!(await isOn(db, "dues", access))) return null;
  if (!can(access, "manage-dues-and-fees")) return "hidden";
  const [account, orders] = await allIn(db, [
    async () => getAccount(db, memberId),
    async () => storeOrdersOwed(db, access),
  ]);
  return account.owedCents + (orders?.get(memberId) ?? 0) || null;
}
