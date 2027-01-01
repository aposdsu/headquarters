import { InvalidInput, NotFound, defineAction } from "../define.ts";
import { z } from "zod";
import {
  featureSwitchAudience,
  grants,
  groups,
  positionTerms,
  positions,
} from "../../db/schema.ts";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/index.ts";
import { keepPastTermsOf } from "../../position-terms.ts";
import type { AuditActor } from "../../audit-record.ts";
import {
  checkCanLead,
  dropLeadersThatCannot,
  setLeader,
} from "../group-leaders.ts";
import { randomUUID } from "node:crypto";
import { dropGiven, heldEver } from "../../position-removal.ts";
import { now } from "../../clock.ts";
import { loadPositionNames } from "../../position-names.ts";
import {
  checkHoldersAsked,
  disable,
  disabledSummary,
} from "../position-changes.ts";
import {
  FEATURE,
  type Named,
  PERMISSION,
  audit,
  name,
} from "./group-action-setup.ts";

/** Renames a group. The example action that proves the pattern. */
export const renameGroup = defineAction({
  name: "groups.rename",
  input: z
    .object({
      groupId: z.uuid(),
      name: z.string().trim().min(1).max(80),
      alsoPastTerms: z.boolean().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const [group] = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .for("update");
    if (!group) throw new NotFound("That group");
    await saveGroupName(tx, group, input.name, input.alsoPastTerms);
    return { id: group.id, name: input.name };
  },
  audit: (input, group) =>
    audit(`Renamed a group${pastToo(input)}`, "group", group),
});

/** For the audit log: the change reached past terms too. */
export const pastToo = (input: { alsoPastTerms?: boolean }) =>
  input.alsoPastTerms ? ". Past terms changed too" : "";

/**
 * Saves a group's name. Past terms keep the old one, unless they're changed
 * too: then those that had it get the new one.
 */
async function saveGroupName(
  tx: Database,
  group: { id: string; name: string },
  name: string,
  alsoPastTerms = false,
) {
  if (name === group.name) return;
  await keepPastTermsOf(tx, [group.id]);
  await tx.update(groups).set({ name }).where(eq(groups.id, group.id));
  if (!alsoPastTerms) return;
  await tx
    .update(positionTerms)
    .set({ groupName: name })
    .where(
      and(
        eq(positionTerms.groupId, group.id),
        eq(positionTerms.groupName, group.name),
      ),
    );
}

/** Refuses a name another group has. */
async function checkGroupName(tx: Database, value: string, self?: string) {
  const [taken] = await tx
    .select({ id: groups.id, name: groups.name })
    .from(groups)
    .where(
      and(
        isNull(groups.deletedAt),
        sql`lower(${groups.name}) = lower(${value})`,
      ),
    );
  if (taken && taken.id !== self) {
    throw new InvalidInput(
      "name",
      `There's already a group called ${taken.name}. Enter a different name.`,
    );
  }
}

/**
 * The one executive board: marking a group unmarks the one before it, and the
 * groups its positions led are left without a leader. Past terms keep who was
 * an officer.
 */
export async function markExecutiveBoard(
  tx: Database,
  by: AuditActor,
  groupId: string,
) {
  const [before] = await tx
    .select({ id: groups.id })
    .from(groups)
    .where(eq(groups.isExecutiveBoard, true));
  await keepPastTermsOf(tx, [groupId, ...(before ? [before.id] : [])]);
  await tx
    .update(groups)
    .set({ isExecutiveBoard: false })
    .where(
      and(eq(groups.isExecutiveBoard, true), sql`${groups.id} <> ${groupId}`),
    );
  await tx
    .update(groups)
    .set({ isExecutiveBoard: true })
    .where(eq(groups.id, groupId));
  await dropLeadersThatCannot(tx, by);
}

/** The form sends a new id each time it opens, so sending it twice makes one group. */
export const createGroup = defineAction({
  name: "groups.create",
  input: z
    .object({
      id: z.uuid().optional(),
      name,
      isExecutiveBoard: z.boolean().optional(),
      /** The position that leads it; null or left out for nobody. */
      ledByPositionId: z.uuid().nullable().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [already] = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(eq(groups.id, id));
    if (already) return { ...already, created: false };
    await checkGroupName(tx, input.name);
    const [made] = await tx
      .insert(groups)
      .values({ id, name: input.name })
      .returning({ id: groups.id, name: groups.name });
    if (input.isExecutiveBoard) await markExecutiveBoard(tx, actor, id);
    if (input.ledByPositionId) {
      await checkCanLead(
        tx,
        { isExecutiveBoard: input.isExecutiveBoard ?? false },
        input.ledByPositionId,
      );
      await setLeader(tx, actor, made!, input.ledByPositionId);
    }
    return { ...made, created: true };
  },
  audit: (_input, group) =>
    group.created ? audit("Added a group", "group", group) : null,
});

/**
 * Renames a group, marks or unmarks it as the executive board, or changes who
 * leads it.
 */
export const updateGroup = defineAction({
  name: "groups.update",
  input: z
    .object({
      groupId: z.uuid(),
      name: name.optional(),
      isExecutiveBoard: z.boolean().optional(),
      /** The position that leads it, or null for nobody; left out, it stays. */
      ledByPositionId: z.uuid().nullable().optional(),
      /** With a new name: past terms that had the old one get it too. */
      alsoPastTerms: z.boolean().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const [group] = await tx
      .select()
      .from(groups)
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .for("update");
    if (!group) throw new NotFound("That group");
    if (input.name !== undefined) {
      await checkGroupName(tx, input.name, group.id);
      await saveGroupName(tx, group, input.name, input.alsoPastTerms);
    }
    if (input.isExecutiveBoard === true && !group.isExecutiveBoard) {
      await markExecutiveBoard(tx, actor, group.id);
    } else if (input.isExecutiveBoard === false && group.isExecutiveBoard) {
      await keepPastTermsOf(tx, [group.id]);
      await tx
        .update(groups)
        .set({ isExecutiveBoard: false })
        .where(eq(groups.id, group.id));
      await dropLeadersThatCannot(tx, actor);
    }
    const name = input.name ?? group.name;
    if (input.ledByPositionId !== undefined) {
      const isExecutiveBoard = input.isExecutiveBoard ?? group.isExecutiveBoard;
      if (input.ledByPositionId) {
        await checkCanLead(tx, { isExecutiveBoard }, input.ledByPositionId);
      }
      await setLeader(tx, actor, { id: group.id, name }, input.ledByPositionId);
    }
    return { id: group.id, name };
  },
  audit: (input, group) =>
    audit(`Changed a group${pastToo(input)}`, "group", group),
});

/** Deletes a position nobody has held, with everything it was given. */
export async function deleteUnheld(
  tx: Database,
  by: AuditActor,
  position: { id: string },
) {
  await dropGiven(tx, position.id);
  await tx
    .update(positions)
    .set({ deletedAt: now() })
    .where(eq(positions.id, position.id));
  await dropLeadersThatCannot(tx, by);
}

/**
 * Deletes a group. Its positions that anyone has held are disabled, so their
 * history stays, and the rest are deleted. The executive board can't be
 * deleted while it's marked, and the Testers group never can. `holderIds` are
 * the people the question named: with them, someone added since stops it.
 */
export const deleteGroup = defineAction({
  name: "groups.delete",
  input: z
    .object({
      groupId: z.uuid(),
      holderIds: z.array(z.uuid()).max(500).optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const [group] = await tx
      .select()
      .from(groups)
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .for("update");
    if (!group) throw new NotFound("That group");
    if (group.isTesters) {
      throw new InvalidInput("groupId", "The Testers group can't be deleted.");
    }
    if (group.isExecutiveBoard) {
      throw new InvalidInput(
        "groupId",
        "Mark another group as the executive board first.",
      );
    }
    const inIt = await tx
      .select({ id: positions.id, name: positions.name })
      .from(positions)
      .where(and(eq(positions.groupId, group.id), isNull(positions.deletedAt)))
      .orderBy(positions.name)
      .for("update");
    const held = await heldEver(
      tx,
      inIt.map((p) => p.id),
    );
    const called = await loadPositionNames(tx);
    const gone: (Named & { summary: string })[] = [];
    for (const { id, name } of inIt) {
      const position = { id, name: called.get(id)! };
      if (held.has(id)) {
        if (input.holderIds) {
          await checkHoldersAsked(tx, { id, name }, input.holderIds);
        }
        const { cameOff } = await disable(tx, actor, position);
        const summary = await disabledSummary(tx, position.name, cameOff);
        gone.push({ ...position, summary });
      } else {
        await deleteUnheld(tx, actor, position);
        gone.push({ ...position, summary: `Deleted ${position.name}` });
      }
    }
    await tx
      .update(groups)
      .set({ deletedAt: now() })
      .where(eq(groups.id, group.id));
    await tx.delete(grants).where(eq(grants.groupId, group.id));
    await tx
      .delete(featureSwitchAudience)
      .where(eq(featureSwitchAudience.groupId, group.id));
    return { id: group.id, name: group.name, positions: gone };
  },
  audit: (_input, group) => [
    audit("Deleted a group", "group", group),
    ...group.positions.map((p) => audit(p.summary, "position", p)),
  ],
});
