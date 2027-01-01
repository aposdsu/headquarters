import { PERMISSIONS, isPermission } from "../../permissions/list.ts";
import { NotFound, defineAction } from "../define.ts";
import { z } from "zod";
import { positionOverrides, positions } from "../../db/schema.ts";
import { now } from "../../clock.ts";
import { eq } from "drizzle-orm";
import { calledNow } from "./group-action-setup.ts";
import { livePosition } from "./manage-positions.ts";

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
