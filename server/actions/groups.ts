import { randomUUID } from "node:crypto";
import {
  and,
  desc,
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
import { listed } from "../../lib/included-types.ts";
import {
  changedPositionKey,
  DISABLED_POSITION,
} from "../../lib/position-changes.ts";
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
  positionTerms,
  terms,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import { isPermission, PERMISSIONS } from "../permissions/list.ts";
import { deleteEnded, giveHoldings, keepEnded } from "../position-holdings.ts";
import { loadPositionNames } from "../position-names.ts";
import { dropGiven, heldEver } from "../position-removal.ts";
import {
  keepPastTerms,
  keepPastTermsOf,
  openTerms,
} from "../position-terms.ts";
import { transitionsOn, syncTransition } from "../transitions.ts";
import { changedSince } from "./changed-since.ts";
import {
  checkCanLead,
  dropLeadersThatCannot,
  setLeader,
} from "./group-leaders.ts";
import {
  accessNow,
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { refuseDeleted } from "./not-deleted.ts";
import {
  checkHoldersAsked,
  disable,
  disabledSummary,
  lockPosition,
} from "./position-changes.ts";

// Groups and positions: the chapter's groups, the positions in each, who
// holds each position in a term, and which group is the executive board (its
// position holders are the officers). Groups never sit inside other groups,
// so the inputs refuse any field they don't name. Deleting only marks a group
// or position deleted, and what was given to it goes. A position anyone has
// held is never deleted, only disabled, so past terms keep their records, and
// they keep the names it had (position-terms.ts). Changing who holds a position
// this term or next keeps its transition between them in step.

const PERMISSION = "manage-groups-and-positions";
const FEATURE = "groups-and-positions";

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

type Named = { id: string; name: string };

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
const pastToo = (input: { alsoPastTerms?: boolean }) =>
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
async function deleteUnheld(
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

/** The form sends a new id each time it opens, so sending it twice makes one position. */
export const createPosition = defineAction({
  name: "groups.create-position",
  input: z
    .object({
      id: z.uuid().optional(),
      groupId: z.uuid(),
      name,
      /** Makes a new one even though a disabled one in the group has the name. */
      separate: z.boolean().optional(),
    })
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
    if (!input.separate) await offerDisabled(tx, input.groupId, input.name);
    const [made] = await tx
      .insert(positions)
      .values({ id, groupId: input.groupId, name: input.name })
      .returning({ id: positions.id, name: positions.name });
    return { ...made, called: await calledNow(tx, id), created: true };
  },
  audit: (_input, position) =>
    position.created ? audit("Added a position", "position", position) : null,
});

/** Refuses a name a disabled position in the group has, saying which it is. */
async function offerDisabled(tx: Database, groupId: string, value: string) {
  const [disabled] = await tx
    .select({ id: positions.id, name: positions.name })
    .from(positions)
    .where(
      and(
        eq(positions.groupId, groupId),
        isNotNull(positions.disabledAt),
        sql`lower(${positions.name}) = lower(${value})`,
      ),
    )
    .orderBy(desc(positions.disabledAt))
    .limit(1);
  if (!disabled) return;
  const message = `${disabled.name} is disabled.`;
  throw new InvalidInput("name", message, {
    name: [message],
    [DISABLED_POSITION]: [disabled.id],
  });
}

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
    const [group] = await tx
      .select({ name: groups.name })
      .from(groups)
      .where(eq(groups.id, groupId));
    throw new InvalidInput("name", `${group!.name} already has ${taken.name}.`);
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
  input: z
    .object({
      positionId: z.uuid(),
      name,
      /** Past terms that had the old name get the new one too. */
      alsoPastTerms: z.boolean().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const position = await livePosition(tx, input.positionId);
    await checkPositionName(tx, position.groupId, input.name, position.id);
    if (input.name !== position.name) {
      await keepPastTerms(tx, [position.id]);
      await tx
        .update(positions)
        .set({ name: input.name })
        .where(eq(positions.id, position.id));
      if (input.alsoPastTerms) {
        await tx
          .update(positionTerms)
          .set({ name: input.name })
          .where(
            and(
              eq(positionTerms.positionId, position.id),
              eq(positionTerms.name, position.name),
            ),
          );
      }
    }
    return {
      id: position.id,
      name: input.name,
      was: position.name,
      called: await calledNow(tx, position.id),
    };
  },
  audit: (input, position) =>
    position.was === position.name
      ? null
      : audit(
          `Renamed ${position.was} to ${position.name}${pastToo(input)}`,
          "position",
          position,
        ),
});

/** A position's account signs in as the chapter, so only admins change it. */
async function adminsOnly(tx: Database, actor: Actor) {
  if (!(await accessNow(tx, actor)).isAdmin) throw new Forbidden();
}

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
  run: async ({ tx, actor, input }) => {
    await adminsOnly(tx, actor);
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
  run: async ({ tx, actor, input }) => {
    await adminsOnly(tx, actor);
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

/**
 * Deletes a position nobody has held in any term, such as one added by
 * mistake. One with anyone on record can only be disabled.
 */
export const deletePosition = defineAction({
  name: "groups.delete-position",
  input: z.object({ positionId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await livePosition(tx, input.positionId);
    if ((await heldEver(tx, [position.id])).size) {
      throw new InvalidInput(
        "",
        `${position.name} has holders on record. Disable it instead.`,
      );
    }
    await deleteUnheld(tx, actor, position);
    return position;
  },
  audit: (_input, position) =>
    audit(`Deleted ${position.called}`, "position", position),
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
    for (const id of positionIds) {
      if (!live.some((p) => p.id === id)) await positionIn(tx, id, term.id);
    }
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

/**
 * A position whose holders in a term are being changed. Only one that isn't
 * disabled can have them this term or later. A term that's over is a record,
 * and a disabled position's can be corrected like any other. `notAdded` says
 * what the refusal means for who was chosen.
 */
async function positionIn(
  tx: Database,
  positionId: string,
  termId: string,
  notAdded: () => Promise<string> = async () => ".",
) {
  const { id, name, groupId, disabledAt } = await lockPosition(tx, positionId);
  const [term] = await tx.select().from(terms).where(eq(terms.id, termId));
  if (!term) throw new NotFound("That term");
  const over = !(await openTerms(tx)).some((t) => t.id === term.id);
  if (disabledAt && !over) {
    throw new InvalidInput("", `${name} was disabled${await notAdded()}`);
  }
  return { id, name, groupId, called: await calledNow(tx, id), over };
}

/**
 * Adds holders to one position for a term, keeping the ones it has. For a term
 * that's over they're only on its record: it gives them nothing.
 */
export const addHolders = defineAction({
  name: "groups.add-holders",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberIds: z.array(z.uuid()).min(1).max(50),
      /** The day they were given it, for a term that's over: Undo sends it. */
      heldFrom: z.iso.date().optional(),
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
    const { over, ...position } = await positionIn(
      tx,
      input.positionId,
      input.termId,
      async () => {
        const names = await loadMemberNames(tx, ids);
        const who = listed([...names.values()].map((m) => m.name).sort());
        return `, so ${who} ${names.size === 1 ? "wasn't" : "weren't"} added.`;
      },
    );
    if (input.heldFrom && !over) {
      throw new InvalidInput("heldFrom", "Only a past term takes a day.");
    }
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
        termId: input.termId,
        ...(input.heldFrom && { heldFrom: input.heldFrom }),
      })),
    );
    // Whether the ones added are in a transition, for the page to say so.
    const transition =
      (await transitionsOn(tx, actor.memberId)) &&
      (await syncTransition(tx, position, input.termId));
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
    const position = await positionIn(tx, input.positionId, input.termId);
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
    return {
      ...position,
      removed: gone.length > 0,
      /** What putting them back on a past term's record needs. */
      heldFrom: gone[0]?.heldFrom ?? null,
    };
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
    // Also while it's disabled: this is only ever about the past.
    const { id, name } = await lockPosition(tx, input.positionId);
    const called = await calledNow(tx, id);
    return { id, name, called, removed: await deleteEnded(tx, input) };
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
        .refine(isPermission, "That permission isn't in the app's list."),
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
