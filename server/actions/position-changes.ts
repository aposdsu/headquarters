import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AuditActor } from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  groups,
  positionHolders,
  positions,
  positionTerms,
  positionUndos,
  terms,
} from "../db/schema.ts";
import { loadLeaders } from "../group-members.ts";
import { loadMemberNames } from "../members/name.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { giversOnly, givesPermissions } from "../permissions/givers.ts";
import { loadPositionNames } from "../position-names.ts";
import {
  dropGiven,
  putBackGiven,
  startEmpty,
  takeEveryoneOff,
  type Given,
} from "../position-removal.ts";
import { keepPastTerms, openTerms } from "../position-terms.ts";
import { InvalidInput, NotFound, defineAction } from "./define.ts";
import { dropLeadersThatCannot, setLeader } from "./group-leaders.ts";

// Moving a position to another group, disabling it and enabling it again, and
// correcting what it was in a past term. Past terms keep what they had: only
// `correctPositionTerm` changes them, and it changes nothing else.

const PERMISSION = "manage-groups-and-positions";
const FEATURE = "groups-and-positions";

/** How long whoever disabled or moved a position can undo it. Its message shows for less. */
const UNDO_MS = 60_000;

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

/** What undoing a change needs: where it left the position, and what it took. */
type Removed = {
  /** The groups it led, which it doesn't any more. */
  led: string[];
} & (
  | { change: "disable"; at: string; given: Given }
  | { change: "move"; from: string; to: string }
);

const audit = (summary: string, position: { id: string; name: string }) => ({
  summary,
  recordType: "position",
  recordId: position.id,
  recordName: position.name,
});

export async function lockPosition(tx: Database, positionId: string) {
  const [position] = await tx
    .select()
    .from(positions)
    .where(eq(positions.id, positionId))
    .for("update");
  // One that's only deleted is gone for good.
  if (!position || (position.deletedAt && !position.disabledAt)) {
    throw new NotFound("That position");
  }
  return position;
}

async function lockGroup(tx: Database, groupId: string) {
  const [group] = await tx
    .select()
    .from(groups)
    .where(and(eq(groups.id, groupId), isNull(groups.deletedAt)))
    .for("update");
  if (!group) throw new NotFound("That group");
  return group;
}

/** Refuses a name another position in the group has, under the field to change. */
async function checkNameFree(
  tx: Database,
  group: { id: string; name: string },
  position: { id: string; name: string },
  field: "name" | "groupId" | "",
) {
  const [taken] = await tx
    .select({ name: positions.name })
    .from(positions)
    .where(
      and(
        eq(positions.groupId, group.id),
        isNull(positions.deletedAt),
        sql`lower(${positions.name}) = lower(${position.name})`,
        sql`${positions.id} <> ${position.id}`,
      ),
    );
  if (taken) {
    throw new InvalidInput(field, `${group.name} already has ${taken.name}.`);
  }
}

const groupsLedBy = async (tx: Database, positionId: string) =>
  [...(await loadLeaders(tx))].flatMap(([groupId, by]) =>
    by === positionId ? [groupId] : [],
  );

/** Keeps what the change took for whoever made it, and answers until when. */
async function keepUndo(
  tx: Database,
  positionId: string,
  byMemberId: string,
  removed: Removed,
): Promise<Date> {
  const row = {
    byMemberId,
    until: new Date(now().getTime() + UNDO_MS),
    removed,
  };
  await tx
    .insert(positionUndos)
    .values({ positionId, ...row })
    .onConflictDoUpdate({ target: positionUndos.positionId, set: row });
  return row.until;
}

const forgetUndo = (tx: Database, positionId: string) =>
  tx.delete(positionUndos).where(eq(positionUndos.positionId, positionId));

/**
 * Disables one position: everyone comes off it, everything it was given goes,
 * and the groups it led have no leader. For the actions that do.
 */
export async function disable(
  tx: Database,
  by: AuditActor,
  position: { id: string },
) {
  const led = await groupsLedBy(tx, position.id);
  const given = await dropGiven(tx, position.id);
  const cameOff = await takeEveryoneOff(tx, position.id);
  const at = now();
  await tx
    .update(positions)
    .set({ deletedAt: at, disabledAt: at })
    .where(eq(positions.id, position.id));
  await forgetUndo(tx, position.id);
  await dropLeadersThatCannot(tx, by);
  return { led, given, cameOff, at };
}

/** "Disabled Treasurer", and who came off it. */
export async function disabledSummary(
  tx: Database,
  called: string,
  cameOff: string[],
) {
  const names = [...(await loadMemberNames(tx, cameOff)).values()].map(
    (m) => m.name,
  );
  return `Disabled ${called}${names.length ? `. Taken off: ${names.sort().join(", ")}` : ""}`;
}

/** Refuses when someone holds one of these this term or later whom the question didn't name. */
export async function checkHoldersAsked(
  tx: Database,
  position: { id: string; name: string },
  asked: string[],
) {
  const open = new Set((await openTerms(tx)).map((t) => t.id));
  const held = await tx
    .select()
    .from(positionHolders)
    .where(eq(positionHolders.positionId, position.id));
  if (held.some((h) => open.has(h.termId) && !asked.includes(h.memberId))) {
    throw new InvalidInput(
      "",
      `Someone was added to ${position.name}. Check it, then disable it again.`,
    );
  }
}

/**
 * Disables a position: it gives nothing from now on and nobody can be assigned
 * to it, and its history stays. `holderIds` are the people the question named,
 * so nobody loses it without being asked about. With nobody in it, whoever
 * disabled it can undo it until `undoUntil`.
 */
export const disablePosition = defineAction({
  name: "groups.disable-position",
  input: z
    .object({
      positionId: z.uuid(),
      holderIds: z.array(z.uuid()).max(500).optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await lockPosition(tx, input.positionId);
    if (position.disabledAt) throw new NotFound("That position");
    await checkHoldersAsked(tx, position, input.holderIds ?? []);
    const called = (await loadPositionNames(tx)).get(position.id)!;
    const { led, given, cameOff, at } = await disable(tx, actor, position);
    const undoUntil = cameOff.length
      ? null
      : await keepUndo(tx, position.id, actor.memberId, {
          change: "disable",
          at: at.toISOString(),
          led,
          given,
        });
    return {
      id: position.id,
      name: position.name,
      undoUntil,
      summary: await disabledSummary(tx, called, cameOff),
    };
  },
  audit: (_input, position) => audit(position.summary, position),
});

/**
 * Enables a disabled position with its history and nothing it gave before. It
 * needs a group when its own was deleted, and another name when its own is
 * taken in the group.
 */
export const enablePosition = defineAction({
  name: "groups.enable-position",
  input: z
    .object({
      positionId: z.uuid(),
      name: name.optional(),
      groupId: z.uuid().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await lockPosition(tx, input.positionId);
    if (!position.disabledAt) throw new NotFound("That position");
    const [old] = await tx
      .select()
      .from(groups)
      .where(eq(groups.id, position.groupId));
    if (old!.deletedAt && !input.groupId) {
      throw new InvalidInput("groupId", `${old!.name} was deleted.`);
    }
    const group = await lockGroup(tx, input.groupId ?? position.groupId);
    const next = { id: position.id, name: input.name ?? position.name };
    await checkNameFree(tx, group, next, "name");
    await keepPastTerms(tx, [position.id]);
    await startEmpty(tx, position.id);
    await tx
      .update(positions)
      .set({
        name: next.name,
        groupId: group.id,
        deletedAt: null,
        disabledAt: null,
      })
      .where(eq(positions.id, position.id));
    await forgetUndo(tx, position.id);
    // Nobody holds it yet, so the check on who gains the permission sees
    // nothing: this is about whoever is assigned next.
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "change-permissions")) {
      const gives = await givesPermissions(tx, [position.id], []);
      if (gives.length) {
        throw new InvalidInput(
          "",
          await giversOnly(
            tx,
            access,
            { people: [], back: false, positions: gives, statuses: [] },
            "save",
          ),
        );
      }
    }
    return next;
  },
  audit: (_input, position) => audit(`Enabled ${position.name}`, position),
});

/**
 * Moves a position to another group from the current term on, with its holders.
 * Off the executive board, the groups it leads have no leader.
 */
export const movePosition = defineAction({
  name: "groups.move-position",
  input: z.object({ positionId: z.uuid(), groupId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await lockPosition(tx, input.positionId);
    if (position.disabledAt) {
      throw new InvalidInput("", `${position.name} was disabled.`);
    }
    const group = await lockGroup(tx, input.groupId);
    const same = { id: position.id, name: position.name };
    if (group.id === position.groupId) {
      return { ...same, groupName: group.name, undoUntil: null, moved: false };
    }
    await checkNameFree(tx, group, position, "groupId");
    const led = await groupsLedBy(tx, position.id);
    await moveTo(tx, position.id, group.id);
    await dropLeadersThatCannot(tx, actor);
    const still = await groupsLedBy(tx, position.id);
    const undoUntil = await keepUndo(tx, position.id, actor.memberId, {
      change: "move",
      from: position.groupId,
      to: group.id,
      led: led.filter((id) => !still.includes(id)),
    });
    return { ...same, groupName: group.name, undoUntil, moved: true };
  },
  audit: (_input, position) =>
    position.moved
      ? audit(`Moved ${position.name} to ${position.groupName}`, position)
      : null,
});

async function moveTo(tx: Database, positionId: string, groupId: string) {
  await keepPastTerms(tx, [positionId]);
  await tx
    .update(positions)
    .set({ groupId })
    .where(eq(positions.id, positionId));
}

/**
 * Undoes the last disable or move of a position, for whoever made it, within a
 * minute. A group it led has it back as its leader unless another was chosen
 * meanwhile.
 */
export const undoPositionChange = defineAction({
  name: "groups.undo-position-change",
  input: z.object({ positionId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await lockPosition(tx, input.positionId);
    const [undo] = await tx
      .delete(positionUndos)
      .where(eq(positionUndos.positionId, position.id))
      .returning();
    const tooLate = () => new InvalidInput("", "It's too late to undo.");
    if (
      !undo ||
      undo.byMemberId !== actor.memberId ||
      undo.until.getTime() < now().getTime()
    ) {
      throw tooLate();
    }
    const removed = undo.removed as Removed;
    if (removed.change === "disable") {
      if (position.disabledAt?.toISOString() !== removed.at) throw tooLate();
      const group = await lockGroup(tx, position.groupId);
      await checkNameFree(tx, group, position, "");
      await tx
        .update(positions)
        .set({ deletedAt: null, disabledAt: null })
        .where(eq(positions.id, position.id));
      await putBackGiven(tx, position.id, removed.given);
    } else {
      if (position.disabledAt || position.groupId !== removed.to) {
        throw tooLate();
      }
      const group = await lockGroup(tx, removed.from);
      await checkNameFree(tx, group, position, "");
      await moveTo(tx, position.id, group.id);
    }
    await leadAgain(tx, actor, position, removed.led);
    return { id: position.id, name: position.name, change: removed.change };
  },
  audit: (_input, position) =>
    audit(
      position.change === "disable"
        ? `Undid disabling ${position.name}`
        : `Undid moving ${position.name}`,
      position,
    ),
});

/** Has it lead these groups again, those nobody else has been chosen for. */
async function leadAgain(
  tx: Database,
  by: AuditActor,
  position: { id: string },
  led: string[],
) {
  const leaders = await loadLeaders(tx);
  for (const groupId of led) {
    if (leaders.has(groupId)) continue;
    const [group] = await tx
      .select()
      .from(groups)
      .where(and(eq(groups.id, groupId), isNull(groups.deletedAt)));
    if (group) await setLeader(tx, by, group, position.id);
  }
  // Another group can have become the executive board meanwhile.
  await dropLeadersThatCannot(tx, by);
}

/**
 * Corrects what a position was in terms that are over: its name, its group's
 * name, and whether its holders were officers. It's the record alone: nothing
 * anyone can do or see depends on it.
 */
export const correctPositionTerm = defineAction({
  name: "groups.correct-position-term",
  input: z
    .object({
      positionId: z.uuid(),
      termIds: z.array(z.uuid()).min(1, "Choose a term.").max(200),
      name,
      groupName: name,
      officers: z.boolean(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const position = await lockPosition(tx, input.positionId);
    await keepPastTerms(tx, [position.id]);
    const termIds = [...new Set(input.termIds)];
    // Every term that's over has a row now, and no other has.
    const changed = await tx
      .update(positionTerms)
      .set({
        name: input.name,
        groupName: input.groupName,
        officers: input.officers,
      })
      .where(
        and(
          eq(positionTerms.positionId, position.id),
          inArray(positionTerms.termId, termIds),
        ),
      )
      .returning({ termId: positionTerms.termId });
    if (changed.length !== termIds.length) {
      throw new InvalidInput("termIds", "Choose a term that's over.");
    }
    const named = await tx
      .select({ name: terms.name })
      .from(terms)
      .where(inArray(terms.id, termIds))
      .orderBy(terms.startsOn);
    return {
      id: position.id,
      name: position.name,
      termNames: named.map((t) => t.name),
    };
  },
  audit: (_input, position) =>
    audit(
      `Changed ${position.name} in ${position.termNames.join(", ")}`,
      position,
    ),
});
