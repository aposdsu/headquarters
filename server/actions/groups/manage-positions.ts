import {
  Forbidden,
  InvalidInput,
  NotFound,
  accessNow,
  defineAction,
} from "../define.ts";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { groups, positionTerms, positions } from "../../db/schema.ts";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/index.ts";
import { DISABLED_POSITION } from "../../../lib/position-changes.ts";
import { keepPastTerms } from "../../position-terms.ts";
import type { Actor } from "../define.ts";
import { getChapterSettings } from "../../chapter-settings.ts";
import { heldEver } from "../../position-removal.ts";
import {
  FEATURE,
  PERMISSION,
  audit,
  calledNow,
  name,
} from "./group-action-setup.ts";
import { deleteUnheld, pastToo } from "./manage-groups.ts";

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

export async function livePosition(tx: Database, positionId: string) {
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
