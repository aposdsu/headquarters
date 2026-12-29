import { randomUUID } from "node:crypto";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { CHANGED_MEANWHILE } from "../../lib/event-changes.ts";
import { changedPositionKey } from "../../lib/position-changes.ts";
import type { AuditActor } from "../audit-record.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  featureSwitchAudience,
  grants,
  groups,
  members,
  positionHolders,
  positionOverrides,
  positions,
  terms,
} from "../db/schema.ts";
import { isPermission, PERMISSIONS } from "../permissions/list.ts";
import { deleteEnded, giveHoldings, keepEnded } from "../position-holdings.ts";
import { loadPositionNames } from "../position-names.ts";
import { transitionsOn, syncTransition } from "../transitions.ts";
import { changedSince } from "./changed-since.ts";
import {
  checkCanLead,
  dropLeadersThatCannot,
  setLeader,
} from "./group-leaders.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";
import { refuseDeleted } from "./not-deleted.ts";

// Groups and positions: the chapter's groups, the positions in each, who
// holds each position in a term, and which group is the executive board (its
// position holders are the officers). Groups never sit inside other groups,
// so the inputs refuse any field they don't name. Deleting only marks a group
// or position deleted, so past terms keep their records; what was given to it
// (grants, overrides, feature switches) goes. Changing who holds a position
// this term or next keeps its transition between them in step.

const PERMISSION = "manage-groups-and-positions";
const FEATURE = "groups-and-positions";

const name = z
  .string()
  .trim()
  .min(1, "Give it a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

const audit = (
  summary: string,
  recordType: "group" | "position",
  record: { id: string; name: string; called?: string },
) => ({
  summary,
  recordType,
  recordId: record.id,
  recordName: record.called ?? record.name,
});

/** A position's name in the audit log, with its group when another has the name. */
const calledNow = async (tx: Database, id: string) =>
  (await loadPositionNames(tx)).get(id)!;

/** Renames a group. The example action that proves the pattern. */
export const renameGroup = defineAction({
  name: "groups.rename",
  input: z
    .object({
      groupId: z.uuid(),
      name: z.string().trim().min(1).max(80),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const [group] = await tx
      .update(groups)
      .set({ name: input.name })
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .returning({ id: groups.id, name: groups.name });
    if (!group) throw new NotFound("That group");
    return group;
  },
  audit: (_input, group) => audit("Renamed a group", "group", group),
});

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
 * groups its positions led are left without a leader.
 */
export async function markExecutiveBoard(
  tx: Database,
  by: AuditActor,
  groupId: string,
) {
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
      await tx
        .update(groups)
        .set({ name: input.name })
        .where(eq(groups.id, group.id));
    }
    if (input.isExecutiveBoard === true && !group.isExecutiveBoard) {
      await markExecutiveBoard(tx, actor, group.id);
    } else if (input.isExecutiveBoard === false && group.isExecutiveBoard) {
      await tx
        .update(groups)
        .set({ isExecutiveBoard: false })
        .where(eq(groups.id, group.id));
      await dropLeadersThatCannot(tx, actor);
    }
    const name = input.name ?? group.name;
    if (input.ledByPositionId !== undefined) {
      const isExecutiveBoard =
        input.isExecutiveBoard ?? group.isExecutiveBoard;
      if (input.ledByPositionId) {
        await checkCanLead(tx, { isExecutiveBoard }, input.ledByPositionId);
      }
      await setLeader(
        tx,
        actor,
        { id: group.id, name },
        input.ledByPositionId,
      );
    }
    return { id: group.id, name };
  },
  audit: (_input, group) => audit("Changed a group", "group", group),
});

/** Takes away what was given to these groups and positions: grants, overrides and feature switches. */
async function dropWhatWasGiven(
  tx: Database,
  groupIds: string[],
  positionIds: string[],
) {
  const given = (t: typeof grants | typeof featureSwitchAudience) =>
    or(inArray(t.groupId, groupIds), inArray(t.positionId, positionIds));
  await tx.delete(grants).where(given(grants));
  await tx.delete(featureSwitchAudience).where(given(featureSwitchAudience));
  await tx
    .delete(positionOverrides)
    .where(inArray(positionOverrides.positionId, positionIds));
}

/**
 * Deletes a group and its positions. The executive board can't be deleted
 * while it's marked, and the Testers group never can.
 */
export const deleteGroup = defineAction({
  name: "groups.delete",
  input: z.object({ groupId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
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
    const at = now();
    const gone = await tx
      .update(positions)
      .set({ deletedAt: at })
      .where(and(eq(positions.groupId, group.id), isNull(positions.deletedAt)))
      .returning({ id: positions.id });
    await tx
      .update(groups)
      .set({ deletedAt: at })
      .where(eq(groups.id, group.id));
    await dropWhatWasGiven(
      tx,
      [group.id],
      gone.map((p) => p.id),
    );
    return { id: group.id, name: group.name };
  },
  audit: (_input, group) => audit("Deleted a group", "group", group),
});

/** The form sends a new id each time it opens, so sending it twice makes one position. */
export const createPosition = defineAction({
  name: "groups.create-position",
  input: z
    .object({ id: z.uuid().optional(), groupId: z.uuid(), name })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  once: (input) => input,
  run: async ({ tx, input }) => {
    const id = input.id ?? randomUUID();
    const [already] = await tx
      .select({ id: positions.id, name: positions.name })
      .from(positions)
      .where(eq(positions.id, id));
    if (already) return { ...already, created: false };
    const [group] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .for("update");
    if (!group) throw new NotFound("That group");
    await checkPositionName(tx, input.groupId, input.name);
    const [made] = await tx
      .insert(positions)
      .values({ id, groupId: input.groupId, name: input.name })
      .returning({ id: positions.id, name: positions.name });
    return { ...made, called: await calledNow(tx, id), created: true };
  },
  audit: (_input, position) =>
    position.created ? audit("Added a position", "position", position) : null,
});

async function checkPositionName(
  tx: Database,
  groupId: string,
  value: string,
  self?: string,
) {
  const [taken] = await tx
    .select({ id: positions.id, name: positions.name })
    .from(positions)
    .where(
      and(
        eq(positions.groupId, groupId),
        isNull(positions.deletedAt),
        sql`lower(${positions.name}) = lower(${value})`,
      ),
    );
  if (taken && taken.id !== self) {
    throw new InvalidInput(
      "name",
      `There's already a position called ${taken.name} in this group. Enter a different name.`,
    );
  }
}

async function livePosition(tx: Database, positionId: string) {
  const [position] = await tx
    .select({
      id: positions.id,
      name: positions.name,
      groupId: positions.groupId,
    })
    .from(positions)
    .where(and(eq(positions.id, positionId), isNull(positions.deletedAt)))
    .for("update");
  if (!position) throw new NotFound("That position");
  return { ...position, called: await calledNow(tx, positionId) };
}

export const renamePosition = defineAction({
  name: "groups.rename-position",
  input: z.object({ positionId: z.uuid(), name }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const position = await livePosition(tx, input.positionId);
    await checkPositionName(tx, position.groupId, input.name, position.id);
    await tx
      .update(positions)
      .set({ name: input.name })
      .where(eq(positions.id, position.id));
    return {
      id: position.id,
      name: input.name,
      called: await calledNow(tx, position.id),
    };
  },
  audit: (_input, position) =>
    audit("Renamed a position", "position", position),
});

/**
 * Sets a position's own chapter Google account. It has to be an address in
 * the chapter's Google Workspace: HQ can't sign in to or check anything else.
 */
export const setPositionAccount = defineAction({
  name: "groups.set-position-account",
  input: z
    .object({
      positionId: z.uuid(),
      email: z
        .string()
        .trim()
        .toLowerCase()
        .pipe(
          z
            .email("Enter an email address, like name@example.com.")
            .max(254, "Enter an email address, like name@example.com."),
        ),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const position = await livePosition(tx, input.positionId);
    const { workspaceDomain } = await getChapterSettings(tx);
    if (!workspaceDomain) {
      throw new InvalidInput(
        "email",
        "Add the chapter's Google Workspace domain first, in Settings, under General.",
      );
    }
    if (input.email.split("@").at(-1) !== workspaceDomain) {
      throw new InvalidInput(
        "email",
        `Use an @${workspaceDomain} address. Accounts outside the chapter's Google Workspace don't work here.`,
      );
    }
    await tx
      .update(positions)
      .set({ accountEmail: input.email })
      .where(eq(positions.id, position.id));
    return position;
  },
  audit: (_input, position) =>
    audit("Set a position's account", "position", position),
});

/** Takes the account off a position. The Google account itself isn't touched. */
export const removePositionAccount = defineAction({
  name: "groups.remove-position-account",
  input: z.object({ positionId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const position = await livePosition(tx, input.positionId);
    const gone = await tx
      .update(positions)
      .set({ accountEmail: null })
      .where(
        and(eq(positions.id, position.id), isNotNull(positions.accountEmail)),
      )
      .returning({ id: positions.id });
    return { ...position, removed: gone.length > 0 };
  },
  audit: (_input, position) =>
    position.removed
      ? audit("Removed a position's account", "position", position)
      : null,
});

/** Deletes a position: its grants and switches go, and its holders' rows stay for past terms. */
export const deletePosition = defineAction({
  name: "groups.delete-position",
  input: z.object({ positionId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await livePosition(tx, input.positionId);
    await tx
      .update(positions)
      .set({ deletedAt: now() })
      .where(eq(positions.id, position.id));
    await dropWhatWasGiven(tx, [], [position.id]);
    await dropLeadersThatCannot(tx, actor);
    return position;
  },
  audit: (_input, position) =>
    audit("Deleted a position", "position", position),
});

/** Refuses holders chosen from a page that no longer shows who holds a position. */
function refuseChangedHolders(
  sent: { positionId: string; memberIds: string[]; loaded?: string[] }[],
  held: { positionId: string; memberId: string }[],
) {
  // One order, so the same people compare as the same.
  const each = (of: (p: (typeof sent)[number]) => string[] | undefined) =>
    Object.fromEntries(
      sent.map((p) => [p.positionId, of(p) && [...new Set(of(p))].sort()]),
    );
  const current = each((p) =>
    held.filter((h) => h.positionId === p.positionId).map((h) => h.memberId),
  );
  const clashes = changedSince(
    each((p) => p.memberIds),
    each((p) => p.loaded),
    current,
  );
  if (!clashes.length) return;
  throw new InvalidInput("", CHANGED_MEANWHILE, {
    "": [CHANGED_MEANWHILE],
    ...Object.fromEntries(
      clashes.map((id) => [changedPositionKey(id), current[id]!]),
    ),
  });
}

/**
 * What Assign positions saves: for each position listed, its holders in the
 * term become exactly these members. Other terms and positions aren't touched.
 * `loaded` is who the page showed holding it: when someone else has changed
 * that since, nothing is saved, and the answer says who holds it now.
 */
export const setPositionHolders = defineAction({
  name: "groups.assign-positions",
  input: z
    .object({
      termId: z.uuid(),
      positions: z
        .array(
          z
            .object({
              positionId: z.uuid(),
              memberIds: z.array(z.uuid()).max(50),
              loaded: z.array(z.uuid()).optional(),
              // Who, of those taken off, should never have held it.
              addedByMistake: z.array(z.uuid()).max(50).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(500),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: "assign-positions",
  run: async ({ tx, actor, input }) => {
    const [term] = await tx
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const positionIds = [...new Set(input.positions.map((p) => p.positionId))];
    // Someone who held one before their account was deleted keeps it.
    const held = await tx
      .select({
        positionId: positionHolders.positionId,
        memberId: positionHolders.memberId,
      })
      .from(positionHolders)
      .where(
        and(
          eq(positionHolders.termId, term.id),
          inArray(positionHolders.positionId, positionIds),
        ),
      );
    refuseChangedHolders(input.positions, held);
    const holds = new Set(held.map((h) => `${h.positionId} ${h.memberId}`));
    await refuseDeleted(
      tx,
      input.positions.flatMap((p) =>
        p.memberIds.filter((id) => !holds.has(`${p.positionId} ${id}`)),
      ),
    );
    const memberIds = [...new Set(input.positions.flatMap((p) => p.memberIds))];
    const live = await tx
      .select({ id: positions.id })
      .from(positions)
      .where(
        and(inArray(positions.id, positionIds), isNull(positions.deletedAt)),
      )
      .for("update");
    if (live.length !== positionIds.length) throw new NotFound("That position");
    const known = memberIds.length
      ? await tx
          .select({ id: members.id })
          .from(members)
          .where(inArray(members.id, memberIds))
      : [];
    if (known.length !== memberIds.length) throw new NotFound("That member");

    const key = (h: { positionId: string; memberId: string }) =>
      `${h.positionId} ${h.memberId}`;
    const rows = input.positions.flatMap((p) =>
      [...new Set(p.memberIds)].map((memberId) => ({
        positionId: p.positionId,
        memberId,
        termId: term.id,
      })),
    );
    // Everyone but those chosen, who keep the day they were given it.
    const gone = await tx
      .delete(positionHolders)
      .where(
        and(
          eq(positionHolders.termId, term.id),
          inArray(positionHolders.positionId, positionIds),
          ...input.positions.flatMap((p) =>
            p.memberIds.length
              ? or(
                  ne(positionHolders.positionId, p.positionId),
                  notInArray(positionHolders.memberId, p.memberIds),
                )
              : [],
          ),
        ),
      )
      .returning();
    const mistakes = new Set(
      input.positions.flatMap((p) =>
        (p.addedByMistake ?? []).map((memberId) =>
          key({ positionId: p.positionId, memberId }),
        ),
      ),
    );
    await keepEnded(tx, gone, (h) => mistakes.has(key(h)));
    await giveHoldings(tx, rows);
    if (await transitionsOn(tx, actor.memberId)) {
      const called = await loadPositionNames(tx);
      for (const { id } of live) {
        await syncTransition(tx, { id, called: called.get(id)! }, term.id);
      }
    }
    return term;
  },
  audit: (_input, term) => ({
    summary: "Assigned positions",
    recordType: "term",
    recordId: term.id,
    recordName: term.name,
  }),
});

/** Adds holders to one position for a term, keeping the ones it has. */
export const addHolders = defineAction({
  name: "groups.add-holders",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberIds: z.array(z.uuid()).min(1).max(50),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  // A position whose override takes "Change permissions" away takes it from
  // whoever is added to it.
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const ids = [...new Set(input.memberIds)];
    await refuseDeleted(tx, ids);
    const position = await livePosition(tx, input.positionId);
    const [term] = await tx
      .select({ id: terms.id })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const known = await tx
      .select({ id: members.id })
      .from(members)
      .where(inArray(members.id, ids));
    if (known.length !== ids.length) throw new NotFound("That member");
    await giveHoldings(
      tx,
      ids.map((memberId) => ({
        positionId: position.id,
        memberId,
        termId: term.id,
      })),
    );
    // Whether the ones added are in a transition, for the page to say so.
    const transition =
      (await transitionsOn(tx, actor.memberId)) &&
      (await syncTransition(tx, position, term.id));
    return { ...position, transition };
  },
  audit: (_input, position) =>
    audit("Added holders to a position", "position", position),
});

/**
 * Takes one person off a position for a term, at once; other terms keep that
 * they held it. When this one is running HQ keeps the dates they held it,
 * unless they were added by mistake.
 */
export const removeHolder = defineAction({
  name: "groups.remove-holder",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberId: z.uuid(),
      addedByMistake: z.boolean().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await livePosition(tx, input.positionId);
    const gone = await tx
      .delete(positionHolders)
      .where(
        and(
          eq(positionHolders.positionId, position.id),
          eq(positionHolders.termId, input.termId),
          eq(positionHolders.memberId, input.memberId),
        ),
      )
      .returning();
    if (!input.addedByMistake) await keepEnded(tx, gone);
    if (gone.length && (await transitionsOn(tx, actor.memberId))) {
      await syncTransition(tx, position, input.termId);
    }
    return { ...position, removed: gone.length > 0 };
  },
  audit: (_input, position) =>
    position.removed
      ? audit("Removed a holder from a position", "position", position)
      : null,
});

/**
 * Takes away the record that someone held a position, for one who was added by
 * mistake and nobody said so when taking them off. What anyone may do doesn't
 * change.
 */
export const removeEndedHolding = defineAction({
  name: "groups.remove-ended-holding",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberId: z.uuid(),
      until: z.iso.date(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const position = await livePosition(tx, input.positionId);
    return { ...position, removed: await deleteEnded(tx, input) };
  },
  audit: (_input, position) =>
    position.removed
      ? audit(
          "Removed the record that someone held a position",
          "position",
          position,
        )
      : null,
});

const permissionLabel = (name: string) =>
  PERMISSIONS.find((p) => p.name === name)?.label ?? name;

/**
 * Adds one permission to a position's holders, or takes it away from them
 * whatever their roles give, on top of its roles. Setting the other effect for
 * the same permission replaces the override. Part of changing permissions, so
 * it needs that permission rather than managing groups.
 */
export const addPositionOverride = defineAction({
  name: "groups.add-override",
  input: z
    .object({
      positionId: z.uuid(),
      permission: z
        .string()
        .min(1, "Choose a permission.")
        .refine(isPermission, "That permission isn't in HQ's list."),
      effect: z.enum(["add", "take-away"], {
        error: "Choose whether it adds or takes away.",
      }),
    })
    .strict(),
  permission: "change-permissions",
  feature: "roles-and-grants",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await livePosition(tx, input.positionId);
    const [row] = await tx
      .insert(positionOverrides)
      .values({
        positionId: position.id,
        permission: input.permission,
        effect: input.effect,
        setByMemberId: actor.memberId,
        setAt: now(),
      })
      .onConflictDoUpdate({
        target: [positionOverrides.positionId, positionOverrides.permission],
        set: {
          effect: input.effect,
          setByMemberId: actor.memberId,
          setAt: now(),
        },
      })
      .returning({ id: positionOverrides.id });
    return {
      id: row.id,
      positionId: position.id,
      name: position.called,
    };
  },
  audit: (input, r) => ({
    summary:
      input.effect === "add"
        ? `Added ${permissionLabel(input.permission)} to a position`
        : `Took ${permissionLabel(input.permission)} away from a position`,
    recordType: "position",
    recordId: r.positionId,
    recordName: r.name,
  }),
});

/** Removes a position's override, so its holders go back to what their roles give. */
export const removePositionOverride = defineAction({
  name: "groups.remove-override",
  input: z.object({ overrideId: z.uuid() }).strict(),
  permission: "change-permissions",
  feature: "roles-and-grants",
  // Removing one that added "Change permissions" takes it away.
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const [found] = await tx
      .select({
        id: positionOverrides.id,
        permission: positionOverrides.permission,
        positionId: positions.id,
        name: positions.name,
      })
      .from(positionOverrides)
      .innerJoin(positions, eq(positions.id, positionOverrides.positionId))
      .where(eq(positionOverrides.id, input.overrideId));
    if (!found) throw new NotFound("That override");
    await tx
      .delete(positionOverrides)
      .where(eq(positionOverrides.id, found.id));
    const called = await calledNow(tx, found.positionId);
    return { ...found, name: called };
  },
  audit: (_input, r) => ({
    summary: `Removed an override on ${permissionLabel(r.permission)} from a position`,
    recordType: "position",
    recordId: r.positionId,
    recordName: r.name,
  }),
});
