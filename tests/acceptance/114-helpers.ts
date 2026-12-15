// Helpers for the ticket 114 specs. They build on 113-helpers.ts (a member of
// its own, a connected Google Calendar, the fake Google's control API) and add
// an audience: a made-up account type or group with members in it, so parallel
// tests never share anything. Not a test file.
import { randomUUID } from "node:crypto";
import { and, eq, gte, lte } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  terms,
} from "../../server/db/schema.ts";
import {
  connect,
  makeMember,
  setGoogle,
  today,
  type FakeCalendar,
} from "./113-helpers";

export { connect, setGoogle, today, type FakeCalendar };

export type Person = Awaited<ReturnType<typeof makeMember>>;

/** The term that includes today, as the permission check reads it. */
async function termToday(): Promise<string> {
  const db = getDb();
  const [t] = await db
    .select({ id: terms.id })
    .from(terms)
    .where(and(lte(terms.startsOn, today()), gte(terms.endsOn, today())));
  if (t) return t.id;
  const [current] = await db
    .select({ id: terms.id })
    .from(terms)
    .where(eq(terms.isCurrent, true));
  if (!current) throw new Error("The seeded database has no term for today.");
  return current.id;
}

/** `count` new members, all with one new account type this term. */
export async function makeAccountTypeAudience(count: number) {
  const db = getDb();
  const termId = await termToday();
  const name = `G114 type ${randomUUID().slice(0, 8)}`;
  const [type] = await db.insert(accountTypes).values({ name }).returning();
  const people: Person[] = [];
  for (let i = 0; i < count; i++) {
    const person = await makeMember();
    const [row] = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, person.email));
    await db
      .insert(memberAccountTypes)
      .values({ memberId: row.id, termId, accountTypeId: type.id });
    people.push(person);
  }
  return { typeId: type.id as string, name, people };
}

/** A new group with one position, held by these members this term. */
export async function makeGroupOf(people: Person[]) {
  const db = getDb();
  const termId = await termToday();
  const name = `G114 group ${randomUUID().slice(0, 8)}`;
  const [group] = await db.insert(groups).values({ name }).returning();
  const [position] = await db
    .insert(positions)
    .values({
      groupId: group.id,
      name: `G114 chair ${randomUUID().slice(0, 8)}`,
    })
    .returning();
  for (const person of people) {
    const [row] = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, person.email));
    await db
      .insert(positionHolders)
      .values({ positionId: position.id, memberId: row.id, termId });
  }
  return {
    groupId: group.id as string,
    positionId: position.id as string,
    name,
  };
}

/** The Sunday of the week `n` weeks from this one, in the chapter's time zone (yyyy-mm-dd). */
export function sundayAhead(n: number): string {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay() + 7 * n);
  return d.toISOString().slice(0, 10);
}

/** `dayOffset` days after a Sunday, as yyyy-mm-dd. */
export function plusDays(date: string, dayOffset: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dayOffset);
  return d.toISOString().slice(0, 10);
}

/** The instant (ISO) of a Pacific wall-clock time such as ("2027-02-10", "10:30"). */
export function pacific(date: string, time: string): string {
  for (const offset of ["-08:00", "-07:00"]) {
    const instant = new Date(`${date}T${time}:00${offset}`);
    const shown = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Los_Angeles",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(instant);
    if (shown === time) return instant.toISOString();
  }
  throw new Error(`No Pacific time ${date} ${time}.`);
}

/** One calendar (the primary one, named Personal) with a busy time of this title. */
export const personal = (
  address: string,
  date: string,
  from: string,
  to: string,
  title: string,
): FakeCalendar => ({
  id: address,
  name: "Personal",
  events: [{ title, start: pacific(date, from), end: pacific(date, to) }],
});

/**
 * The accessible text of one cell, DESIGN.md > Heat map: "Thursday, March 25,
 * 7:00 PM: 28 of 34 free". Returns the part before the counts.
 */
export function cellLabel(date: string, time: string): string {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
  return `${day}, ${time}`;
}
