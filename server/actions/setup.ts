import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  grants,
  groups,
  rolePermissions,
  roles,
} from "../db/schema.ts";
import { defaultPermissions } from "../permissions/list.ts";
import { loadPositionNames } from "../position-names.ts";
import {
  CHAIR_ROW,
  FINISHED_ROW,
  leaders,
  PRESIDENT_ROW,
  setupFinished,
  setupProgress,
  startingTerm,
  STARTING_ROLES,
  TREASURER_ROW,
  type Named,
} from "../setup.ts";
import { budgetAccessChanges } from "../budgets.ts";
import {
  defineAction,
  defineRead,
  defineSystemAction,
  InvalidInput,
  NotFound,
} from "./define.ts";
import { markExecutiveBoard } from "./groups.ts";

// The setup checklist's changes. Finishing adds roles and grants once, and
// saves the starter Chair role: after that they're ordinary ones, and HQ
// never puts back what an admin changes or removes.

// Both decide who gets permissions.
const PERMISSION = "change-permissions";
const FEATURE = "chapter-setup";

const treasurerId = z.uuid({ error: "Choose a position." });
const presidentId = z.uuid({ error: "Choose a position." }).nullable();

/** A position the chapter still has, by id. */
async function livePosition(tx: Database, id: string): Promise<Named> {
  const name = (await loadPositionNames(tx, { deleted: false })).get(id);
  if (!name) throw new NotFound("That position");
  return { id, name };
}

async function saveSetting(tx: Database, name: string, value: string) {
  await tx
    .insert(chapterSettings)
    .values({ name, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

/** Saves the Treasurer's position and the President's: null clears the President, undefined leaves it. */
async function savePositions(
  tx: Database,
  treasurer: string,
  president: string | null | undefined,
): Promise<string> {
  const names = [(await livePosition(tx, treasurer)).name];
  await saveSetting(tx, TREASURER_ROW, treasurer);
  if (president) {
    names.push((await livePosition(tx, president)).name);
    await saveSetting(tx, PRESIDENT_ROW, president);
  } else if (president === null) {
    await tx
      .delete(chapterSettings)
      .where(eq(chapterSettings.name, PRESIDENT_ROW));
  }
  return names.join(" · ");
}

/** Marks the executive board and remembers which positions are the Treasurer and President. */
export const chooseLeaders = defineAction({
  name: "setup.choose-leaders",
  input: z
    .object({
      groupId: z.uuid({ error: "Choose a group." }),
      positionId: treasurerId,
      presidentPositionId: presidentId.optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const [group] = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .for("update");
    if (!group) throw new NotFound("That group");
    await markExecutiveBoard(tx, actor, group.id);
    const chosen = await savePositions(
      tx,
      input.positionId,
      input.presidentPositionId,
    );
    return { name: `${group.name} · ${chosen}` };
  },
  audit: (input, chosen) => ({
    summary:
      input.presidentPositionId === undefined
        ? "Chose the executive board and Treasurer"
        : "Chose the executive board, Treasurer and President",
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: chosen.name,
  }),
});

/** The Treasurer and President group in Chapter settings. */
export const choosePositions = defineAction({
  name: "setup.choose-positions",
  input: z
    .object({ positionId: treasurerId, presidentPositionId: presidentId })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => ({
    name: await savePositions(tx, input.positionId, input.presidentPositionId),
  }),
  audit: (_input, chosen) => ({
    summary: "Chose the Treasurer and President",
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: chosen.name,
  }),
});

/** Who saving these choices would stop or start seeing every budget, to confirm first. */
export const previewPositions = defineRead({
  input: z
    .object({
      positionId: treasurerId,
      presidentPositionId: presidentId.optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }) => {
    await livePosition(db, input.positionId);
    if (input.presidentPositionId) {
      await livePosition(db, input.presidentPositionId);
    }
    const { president } = await leaders(db);
    return budgetAccessChanges(db, {
      treasurerPositionId: input.positionId,
      presidentPositionId:
        input.presidentPositionId === undefined
          ? (president?.id ?? null)
          : input.presidentPositionId,
    });
  },
});

/** A new role under this name, or "name 2" when the chapter already has one: its roles are never changed. */
async function newRole(
  tx: Database,
  name: string,
  id?: string,
): Promise<Named> {
  const rows = await tx.select({ name: roles.name }).from(roles);
  const taken = new Set(rows.map((r) => r.name.toLowerCase()));
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name} ${n}`;
  const [made] = await tx
    .insert(roles)
    .values({ id, name: free })
    .returning({ id: roles.id, name: roles.name });
  return made;
}

/**
 * Saves which role is the starter Chair, granted to nobody, once. Every
 * database already has a role named "Chair", made by a migration, so that one
 * is taken: chairs edit events through calendars instead. With none, it's
 * made. Returns the role, or null when it was already saved, even if an admin
 * has since deleted it.
 */
async function saveChairRole(tx: Database): Promise<Named | null> {
  const [named] = await tx
    .select({ id: roles.id, name: roles.name })
    .from(roles)
    .where(eq(roles.name, "Chair"));
  const id = named?.id ?? randomUUID();
  // Saved first, so only the call that saves it changes anything: a second
  // call, or one at the same moment, does nothing.
  const [first] = await tx
    .insert(chapterSettings)
    .values({ name: CHAIR_ROW, value: id })
    .onConflictDoNothing()
    .returning({ name: chapterSettings.name });
  if (!first) return null;
  if (named) return named;
  const made = await newRole(tx, "Chair", id);
  await tx.insert(rolePermissions).values(
    defaultPermissions("chair").map((permission) => ({
      roleId: id,
      permission,
    })),
  );
  return made;
}

/**
 * Creates the starting permissions for the term officers are in, or the next
 * to start. The finished marker goes in first, so only the call that inserts
 * it does anything: a second call, or one at the same moment, changes nothing.
 */
export const finishSetup = defineAction({
  name: "setup.finish",
  input: z.object({}).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx }) => {
    const [first] = await tx
      .insert(chapterSettings)
      .values({ name: FINISHED_ROW, value: now().toISOString() })
      .onConflictDoNothing()
      .returning({ name: chapterSettings.name });
    if (!first) return { finished: false };

    const { steps } = await setupProgress(tx);
    const term = await startingTerm(tx);
    const { board, treasurer } = await leaders(tx);
    // Refusing undoes the marker too.
    if (steps.some((s) => !s.optional && !s.done) || !board || !treasurer) {
      throw new InvalidInput("", "Finish the required steps first.");
    }
    if (!term) {
      throw new InvalidInput(
        "",
        "Every term is over. Add the current term, or the next one, in Settings › Terms, then finish setup.",
      );
    }
    for (const role of STARTING_ROLES) {
      const { id: roleId } = await newRole(tx, role.name);
      await tx
        .insert(rolePermissions)
        .values(role.permissions.map((permission) => ({ roleId, permission })));
      await tx.insert(grants).values({
        roleId,
        termId: term.id,
        ...(role.to === "board"
          ? { groupId: board.id }
          : { positionId: treasurer.id }),
      });
    }
    await saveChairRole(tx);
    return { finished: true };
  },
  audit: (_input, result) =>
    result.finished
      ? {
          summary: "Finished setup and gave the starting permissions",
          recordType: "chapter-settings",
          recordId: "chapter",
          recordName: "Setup checklist",
        }
      : null,
});

/**
 * Saves the starter Chair role for a chapter set up before finishing saved
 * it. The migrate script runs it before every build, so every database gets
 * it once; before setup is finished, or once it's saved, it does nothing.
 */
export const addChairRoleAsSystemAdmin = defineSystemAction({
  name: "setup.add-chair-role",
  input: z.object({}).strict(),
  run: async ({ tx }) => {
    const role = (await setupFinished(tx)) ? await saveChairRole(tx) : null;
    return { added: role !== null, role };
  },
  audit: (_input, { role }) =>
    role
      ? {
          summary: "Added the starter Chair role",
          recordType: "role",
          recordId: role.id,
          recordName: role.name,
        }
      : null,
});
