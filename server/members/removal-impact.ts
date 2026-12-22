import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { positionHolders, positions, terms } from "../db/schema.ts";
import { getAccount, storeOrdersOwed } from "../dues.ts";
import { canSeeEvent, getEvent, upcomingPlaces } from "../events.ts";
import { isOn } from "../features/check.ts";
import { can, type Access } from "../permissions/check.ts";
import { currentTerm } from "../requirements.ts";
import { listOwnTasks } from "../tasks.ts";
import { transitionsOn } from "../transitions.ts";
import { unendedTermIds } from "./removal.ts";

export type RemovalImpact = {
  /** The positions they leave, with the term's name, soonest term first. */
  positions: { name: string; term: string }[];
  /**
   * The upcoming events they come off, waiting lists included, and the first
   * one the officer may see: "Beach cleanup, Sat, Mar 20".
   */
  events: { count: number; first: string | null };
  /** Their open tasks' titles, without the dues task: the money is still owed. */
  tasks: string[];
  /**
   * What they still owe; null when that's nothing or dues are off, and
   * "hidden" for an officer who may not see money, whether or not they owe.
   */
  owedCents: number | "hidden" | null;
};

/** What removing a member changes, as the officer asking may know it. */
export async function removalImpact(
  db: Database,
  access: Access,
  memberId: string,
): Promise<RemovalImpact> {
  const [held, upcoming, open, owedCents] = await Promise.all([
    positionsLeft(db, memberId),
    eventsLeft(db, access, memberId),
    openTasks(db, access, memberId),
    stillOwed(db, access, memberId),
  ]);
  return { positions: held, events: upcoming, tasks: open, owedCents };
}

/** The positions they hold in terms that haven't ended. */
async function positionsLeft(db: Database, memberId: string) {
  const termIds = await unendedTermIds(db);
  if (termIds.length === 0) return [];
  return db
    .select({ name: positions.name, term: terms.name })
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
}

async function eventsLeft(db: Database, access: Access, memberId: string) {
  const places = await upcomingPlaces(db, memberId);
  // An event can be for some members only, so its name is shown only to an
  // officer who could open it.
  for (const place of places) {
    const event = await getEvent(db, place.id);
    if (!event || !canSeeEvent(access, event)) continue;
    const { timeZone } = await getChapterSettings(db);
    const day = formatChapterTime(place.startsAt, timeZone, "EEE, MMM d");
    return { count: places.length, first: `${place.title}, ${day}` };
  }
  return { count: places.length, first: null };
}

async function openTasks(db: Database, access: Access, memberId: string) {
  if (!(await isOn(db, "tasks", access))) return [];
  const term = await currentTerm(db);
  if (!term) return [];
  const { todo } = await listOwnTasks(db, memberId, {
    termId: term.id,
    transitions: await transitionsOn(db, memberId),
  });
  return todo.filter((t) => t.how !== "dues").map((t) => t.title);
}

async function stillOwed(db: Database, access: Access, memberId: string) {
  if (!(await isOn(db, "dues", access))) return null;
  if (!can(access, "manage-dues-and-fees")) return "hidden";
  const [account, orders] = await Promise.all([
    getAccount(db, memberId),
    storeOrdersOwed(db, access),
  ]);
  return account.owedCents + (orders?.get(memberId) ?? 0) || null;
}
