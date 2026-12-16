import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  grants,
  groups,
  positions,
  rolePermissions,
  roles,
} from "../db/schema.ts";
import {
  FINISHED_ROW,
  leaders,
  setupProgress,
  STARTING_ROLES,
  TREASURER_ROW,
} from "../setup.ts";
import { termForToday } from "../terms.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";
import { markExecutiveBoard } from "./groups.ts";

// The setup checklist's two changes. Finishing only ever adds roles and
// grants, once: after that they're ordinary ones, and HQ never puts back what
// an admin changes or removes.

// Both decide who gets permissions.
const PERMISSION = "change-permissions";
const FEATURE = "chapter-setup";

/** Marks the executive board and remembers which position is the Treasurer. */
export const chooseLeaders = defineAction({
  name: "setup.choose-leaders",
  input: z
    .object({
      groupId: z.uuid({ error: "Choose a group." }),
      positionId: z.uuid({ error: "Choose a position." }),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [group] = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
      .for("update");
    if (!group) throw new NotFound("That group");
    const [position] = await tx
      .select({ id: positions.id, name: positions.name })
      .from(positions)
      .where(
        and(eq(positions.id, input.positionId), isNull(positions.deletedAt)),
      );
    if (!position) throw new NotFound("That position");
    await markExecutiveBoard(tx, group.id);
    await tx
      .insert(chapterSettings)
      .values({ name: TREASURER_ROW, value: position.id })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: position.id },
      });
    return { name: `${group.name} · ${position.name}` };
  },
  audit: (_input, chosen) => ({
    summary: "Chose the executive board and Treasurer",
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: chosen.name,
  }),
});

/** A new role under this name, or "name 2" when the chapter already has one: its roles are never changed. */
async function newRole(tx: Database, name: string): Promise<string> {
  const rows = await tx.select({ name: roles.name }).from(roles);
  const taken = new Set(rows.map((r) => r.name.toLowerCase()));
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name} ${n}`;
  const [made] = await tx
    .insert(roles)
    .values({ name: free })
    .returning({ id: roles.id });
  return made.id;
}

/**
 * Creates the starting permissions for this term. The finished marker goes in
 * first, so only the call that inserts it does anything: a second call, or one
 * at the same moment, changes nothing.
 */
export const finishSetup = defineAction({
  name: "setup.finish",
  input: z.object({}).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx }) => {
    const [first] = await tx
      .insert(chapterSettings)
      .values({ name: FINISHED_ROW, value: now().toISOString() })
      .onConflictDoNothing()
      .returning({ name: chapterSettings.name });
    if (!first) return { finished: false };

    const { steps } = await setupProgress(tx);
    const term = await termForToday(tx);
    const { board, treasurer } = await leaders(tx);
    // Refusing undoes the marker too.
    if (
      steps.some((s) => !s.optional && !s.done) ||
      !term ||
      !board ||
      !treasurer
    ) {
      throw new InvalidInput("", "Finish the required steps first.");
    }
    for (const role of STARTING_ROLES) {
      const roleId = await newRole(tx, role.name);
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
