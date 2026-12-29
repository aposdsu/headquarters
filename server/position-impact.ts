import { and, eq, inArray, isNull } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { groups, positionHolders, positions } from "./db/schema.ts";
import { loadLeaders, saveLeader } from "./group-members.ts";
import { loadMemberNames, type MemberName } from "./members/name.ts";
import { loadAccessOfMany, type Access } from "./permissions/check.ts";
import { PERMISSIONS } from "./permissions/list.ts";
import { heldEver } from "./position-removal.ts";
import { openTerms } from "./position-terms.ts";
import { leaders } from "./setup.ts";

// What disabling or moving a position, or deleting a group, would change, for
// the question asked first. Who gains or loses what is found by making the
// change and undoing it, so it's always what the permission check would say.

/** Thrown to undo what was only tried. */
class Undo extends Error {}

async function trying<T>(
  db: Database,
  change: (tx: Database) => Promise<unknown>,
  read: (tx: Database) => Promise<T>,
): Promise<T> {
  let found: { value: T } | undefined;
  try {
    await db.transaction(async (tx) => {
      await change(tx);
      found = { value: await read(tx) };
      throw new Undo();
    });
  } catch (error) {
    if (!(error instanceof Undo)) throw error;
  }
  return found!.value;
}

/** What gives them permissions: their roles, and what a position adds, by name. */
const givenTo = (access: Access) =>
  new Set(
    [...access.permissions].flatMap(([permission, sources]) =>
      sources.flatMap((s) =>
        s.kind === "admin"
          ? []
          : s.kind === "override"
            ? (PERMISSIONS.find((p) => p.name === permission)?.label ?? [])
            : s.roleName,
      ),
    ),
  );

export type PersonChange = {
  id: string;
  name: string;
  officer: "starts" | "stops" | null;
  gets: string[];
  loses: string[];
};

/** How these people's access differs once the change is made. */
async function peopleChanged(
  db: Database,
  memberIds: string[],
  change: (tx: Database) => Promise<unknown>,
): Promise<PersonChange[]> {
  if (!memberIds.length) return [];
  const before = await loadAccessOfMany(db, memberIds);
  const after = await trying(db, change, (tx) =>
    loadAccessOfMany(tx, memberIds),
  );
  const less = (a: Set<string>, b: Set<string>) =>
    [...a].filter((x) => !b.has(x)).sort();
  const names = await loadMemberNames(db, memberIds);
  return [...names.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ id, name }) => {
      const [was, will] = [before(id), after(id)];
      return {
        id,
        name,
        officer:
          was.onExecutiveBoard === will.onExecutiveBoard
            ? null
            : will.onExecutiveBoard
              ? "starts"
              : "stops",
        gets: less(givenTo(will), givenTo(was)),
        loses: less(givenTo(was), givenTo(will)),
      };
    });
}

/** Everyone holding a position this term or later, with each term. */
async function holdersFromNow(db: Database, positionIds: string[]) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const open = await openTerms(db);
  if (!open.length || !positionIds.length) return [];
  const held = await db
    .select()
    .from(positionHolders)
    .where(
      and(
        inArray(positionHolders.positionId, positionIds),
        inArray(
          positionHolders.termId,
          open.map((t) => t.id),
        ),
      ),
    );
  return open.flatMap((t) =>
    held
      .filter((h) => h.termId === t.id)
      .map((h) => ({
        memberId: h.memberId,
        termName: t.name,
        later: t.startsOn > today,
      })),
  );
}

/** Who has the position's permissions today, a hand-over finished early included. */
async function haveItNow(
  db: Database,
  positionId: string,
  held: { memberId: string; later: boolean }[],
): Promise<string[]> {
  const ids = [...new Set(held.map((h) => h.memberId))];
  if (!ids.length) return [];
  const access = await loadAccessOfMany(db, ids);
  const thisTerm = new Set(held.filter((h) => !h.later).map((h) => h.memberId));
  return ids.filter(
    (id) => thisTerm.has(id) || access(id).positionIds.includes(positionId),
  );
}

const groupNames = async (db: Database, ids: string[]) =>
  ids.length
    ? (
        await db
          .select({ name: groups.name })
          .from(groups)
          .where(inArray(groups.id, ids))
          .orderBy(groups.name)
      ).map((g) => g.name)
    : [];

const ledBy = async (db: Database, positionId: string) =>
  [...(await loadLeaders(db))].flatMap(([groupId, by]) =>
    by === positionId ? [groupId] : [],
  );

/** What disabling a position takes away, and `holderIds` for its action. */
export async function disableImpact(db: Database, positionId: string) {
  const [position] = await db
    .select()
    .from(positions)
    .where(eq(positions.id, positionId));
  const held = await holdersFromNow(db, [positionId]);
  const names = await loadMemberNames(
    db,
    held.map((h) => h.memberId),
  );
  const people = await peopleChanged(
    db,
    await haveItNow(db, positionId, held),
    // Its rows are enough for what its holders can do.
    (tx) =>
      tx
        .update(positions)
        .set({ deletedAt: now() })
        .where(eq(positions.id, positionId)),
  );
  const { treasurer, president } = await leaders(db);
  return {
    people: people.map(({ gets: _, ...p }) => p),
    later: held.flatMap((h) => {
      const member = h.later && names.get(h.memberId);
      return member
        ? [{ id: member.id, name: member.name, termName: h.termName }]
        : [];
    }),
    groups: await groupNames(db, await ledBy(db, positionId)),
    accountEmail: position?.accountEmail ?? null,
    treasurer: treasurer?.id === positionId,
    president: president?.id === positionId,
    holderIds: [...new Set(held.map((h) => h.memberId))],
  };
}

/** What moving a position to another group changes today. */
export async function moveImpact(
  db: Database,
  positionId: string,
  groupId: string,
) {
  const [to] = await db
    .select({ isExecutiveBoard: groups.isExecutiveBoard })
    .from(groups)
    .where(eq(groups.id, groupId));
  const held = await holdersFromNow(db, [positionId]);
  const led = to?.isExecutiveBoard ? [] : await ledBy(db, positionId);
  const people = await peopleChanged(
    db,
    await haveItNow(db, positionId, held),
    async (tx) => {
      await tx
        .update(positions)
        .set({ groupId })
        .where(eq(positions.id, positionId));
      for (const id of led) await saveLeader(tx, id, null);
    },
  );
  return {
    people: people.filter((p) => p.officer || p.gets.length || p.loses.length),
    groups: await groupNames(db, led),
  };
}

/** What deleting a group does to its positions and whoever holds them. */
export async function deleteGroupImpact(db: Database, groupId: string) {
  const inIt = await db
    .select({ id: positions.id, name: positions.name })
    .from(positions)
    .where(and(eq(positions.groupId, groupId), isNull(positions.deletedAt)))
    .orderBy(positions.name);
  const ids = inIt.map((p) => p.id);
  const held = await heldEver(db, ids);
  const names = await loadMemberNames(
    db,
    (await holdersFromNow(db, ids)).map((h) => h.memberId),
  );
  return {
    people: [...names.values()].sort((a: MemberName, b: MemberName) =>
      a.name.localeCompare(b.name),
    ),
    disabled: inIt.filter((p) => held.has(p.id)),
    deleted: inIt.filter((p) => !held.has(p.id)),
  };
}
