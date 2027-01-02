import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  grants,
  groups,
  members,
  rolePermissions,
  roles,
  terms,
} from "../db/schema.ts";
import { memberName } from "../members/name.ts";
import { reachesGiver, selfGrantRefusal } from "../permissions/self-grant.ts";
import { isPermission, PERMISSIONS } from "../permissions/list.ts";
import { hiddenPermissions } from "../permissions/offered.ts";
import { loadPositionNames } from "../position-names.ts";
import { fieldEntries, listValue } from "../audit-changes.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";
import { refuseDeleted } from "./not-deleted.ts";

// Roles (named sets of HQ's permissions) and grants (a role given to one
// group, position, account type or member for one term). Every grant takes
// effect directly; the permission check reads them on each request, so a
// change reaches the people it covers on their next action.

const PERMISSION = "change-permissions";
const ASSIGN = "assign-roles";
const FEATURE = "roles-and-grants";

const roleFields = {
  name: z
    .string()
    .trim()
    .min(1, "Give the role a name.")
    .max(80, "Keep the name to 80 characters or fewer."),
  permissions: z
    .array(
      z
        .string()
        .refine(isPermission, "That permission isn't in the app's list."),
    )
    .min(1, "Choose at least one permission.")
    .max(100),
};

/** Refuses a name another role has, whatever its capitals. */
async function checkRoleName(tx: Database, value: string, self?: string) {
  const [taken] = await tx
    .select({ id: roles.id, name: roles.name })
    .from(roles)
    .where(sql`lower(${roles.name}) = lower(${value})`);
  if (taken && taken.id !== self) {
    throw new InvalidInput(
      "name",
      `There's already a role called ${taken.name}.`,
    );
  }
}

async function setPermissions(tx: Database, roleId: string, names: string[]) {
  await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
  await tx
    .insert(rolePermissions)
    .values([...new Set(names)].map((permission) => ({ roleId, permission })));
}

const roleAudit = (summary: string, role: { id: string; name: string }) => ({
  summary,
  recordType: "role",
  recordId: role.id,
  recordName: role.name,
});

/** The form sends a new id each time it opens, so sending it twice makes one role. */
export const createRole = defineAction({
  name: "roles.create",
  input: z.object({ id: z.uuid().optional(), ...roleFields }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  // The order they were ticked in isn't a change.
  once: (input) => ({ ...input, permissions: input.permissions.toSorted() }),
  run: async ({ tx, input }) => {
    const id = input.id ?? randomUUID();
    const [already] = await tx
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(eq(roles.id, id));
    if (already) return { ...already, created: false };
    await checkRoleName(tx, input.name);
    await tx.insert(roles).values({ id, name: input.name });
    await setPermissions(tx, id, input.permissions);
    return { id, name: input.name, created: true };
  },
  audit: (_input, role) =>
    role.created ? roleAudit("Added a role", role) : null,
});

/** The names of a role's permissions, as the role's page shows them. */
async function permissionLabels(tx: Database, roleId: string) {
  const held = await tx
    .select({ permission: rolePermissions.permission })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));
  return held.flatMap(
    ({ permission }) =>
      PERMISSIONS.find((p) => p.name === permission)?.label ?? [],
  );
}

/**
 * The role's permissions that no form shows, because their feature is off for
 * everyone or HQ no longer has them: going back a version needs those. A form
 * left open since before one existed doesn't send it, and nobody could see that
 * saving took it away.
 */
async function keptWhileHidden(tx: Database, roleId: string) {
  const hidden: ReadonlySet<string> = await hiddenPermissions(tx);
  const held = await tx
    .select({ permission: rolePermissions.permission })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));
  return held
    .map((h) => h.permission)
    .filter((p) => hidden.has(p) || !isPermission(p));
}

/** Renames a role and makes its permissions the ones listed, and any it has that aren't shown. */
export const updateRole = defineAction({
  name: "roles.update",
  input: z.object({ roleId: z.uuid(), ...roleFields }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    await checkRoleName(tx, input.name, input.roleId);
    const [was] = await tx
      .select({ name: roles.name })
      .from(roles)
      .where(eq(roles.id, input.roleId));
    const heldBefore = await permissionLabels(tx, input.roleId);
    const [role] = await tx
      .update(roles)
      .set({ name: input.name })
      .where(eq(roles.id, input.roleId))
      .returning({ id: roles.id, name: roles.name });
    if (!role) throw new NotFound("That role");
    await setPermissions(tx, role.id, [
      ...input.permissions,
      ...(await keptWhileHidden(tx, role.id)),
    ]);
    return {
      ...role,
      changes: [
        { field: "Name", before: was?.name ?? null, after: role.name },
        {
          field: "Permissions",
          before: listValue(heldBefore),
          after: listValue(await permissionLabels(tx, role.id)),
        },
      ],
    };
  },
  audit: (_input, role) =>
    fieldEntries(roleAudit("Changed a role", role), role.changes),
});

/** Deletes a role; its grants go with it. */
export const deleteRole = defineAction({
  name: "roles.delete",
  input: z.object({ roleId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const [role] = await tx
      .delete(roles)
      .where(eq(roles.id, input.roleId))
      .returning({ id: roles.id, name: roles.name });
    if (!role) throw new NotFound("That role");
    return role;
  },
  audit: (_input, role) => roleAudit("Deleted a role", role),
});

const holderFields = [
  "groupId",
  "positionId",
  "accountTypeId",
  "memberId",
] as const;

async function livePosition(tx: Database, id: string) {
  const name = (await loadPositionNames(tx, { deleted: false })).get(id);
  return name ? [{ name }] : [];
}

/** The holder's name ("Executive Board", "Alex Kim"), or NotFound for one that's gone. */
async function holderName(
  tx: Database,
  input: Partial<Record<(typeof holderFields)[number], string>>,
): Promise<string> {
  const rows = input.groupId
    ? await tx
        .select({ name: groups.name })
        .from(groups)
        .where(and(eq(groups.id, input.groupId), isNull(groups.deletedAt)))
    : input.positionId
      ? await livePosition(tx, input.positionId)
      : input.accountTypeId
        ? await tx
            .select({ name: accountTypes.name })
            .from(accountTypes)
            .where(
              and(
                eq(accountTypes.id, input.accountTypeId),
                isNull(accountTypes.deletedAt),
              ),
            )
        : (
            await tx
              .select({
                firstName: members.firstName,
                preferredFirstName: members.preferredFirstName,
                lastName: members.lastName,
              })
              .from(members)
              .where(eq(members.id, input.memberId!))
          ).map((m) => ({ name: memberName(m) }));
  if (!rows[0]) throw new NotFound("Who it's given to");
  return rows[0].name;
}

/** Gives a role to one group, position, account type or member, for a term. */
export const grantRole = defineAction({
  name: "grants.create",
  input: z
    .object({
      roleId: z.uuid({ error: "Choose a role." }),
      termId: z.uuid({ error: "Choose a term." }),
      groupId: z.uuid().optional(),
      positionId: z.uuid().optional(),
      accountTypeId: z.uuid().optional(),
      memberId: z.uuid().optional(),
    })
    .strict()
    .refine((g) => holderFields.filter((f) => g[f]).length === 1, {
      error: "Choose who gets it.",
      path: ["holder"],
    }),
  permission: ASSIGN,
  feature: FEATURE,
  permissionGiversCheck: true,
  assignsRoles: true,
  run: async ({ tx, actor, input }) => {
    const [role] = await tx
      .select({ name: roles.name })
      .from(roles)
      .where(eq(roles.id, input.roleId));
    if (!role) throw new NotFound("That role");
    const [term] = await tx
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    if (input.memberId) await refuseDeleted(tx, [input.memberId]);
    const holder = await holderName(tx, input);
    const target = input.groupId
      ? { kind: "group" as const, id: input.groupId }
      : input.positionId
        ? { kind: "position" as const, id: input.positionId }
        : input.accountTypeId
          ? { kind: "account-type" as const, id: input.accountTypeId }
          : { kind: "member" as const, id: input.memberId! };
    if (await reachesGiver(tx, actor.memberId, target, input.termId)) {
      throw new InvalidInput(
        "",
        target.kind === "member"
          ? selfGrantRefusal.role
          : selfGrantRefusal.through(
              target.kind === "account-type"
                ? `Account type: ${holder}`
                : holder,
            ),
      );
    }
    const [made] = await tx
      .insert(grants)
      .values({
        roleId: input.roleId,
        termId: input.termId,
        groupId: input.groupId,
        positionId: input.positionId,
        accountTypeId: input.accountTypeId,
        memberId: input.memberId,
      })
      .onConflictDoNothing()
      .returning({ id: grants.id });
    if (!made) {
      throw new InvalidInput(
        "holder",
        `${role.name} is already granted to ${holder} for ${term.name}.`,
      );
    }
    return { id: made.id, name: `${role.name} to ${holder}` };
  },
  audit: (_input, grant) => ({
    summary: "Granted a role",
    recordType: "grant",
    recordId: grant.id,
    recordName: grant.name,
  }),
});

/** Takes a grant away; the people it covered lose its permissions on their next action. */
export const removeGrant = defineAction({
  name: "grants.remove",
  input: z.object({ grantId: z.uuid() }).strict(),
  permission: ASSIGN,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  assignsRoles: true,
  run: async ({ tx, input }) => {
    const [grant] = await tx
      .select({ id: grants.id, name: roles.name })
      .from(grants)
      .innerJoin(roles, eq(roles.id, grants.roleId))
      .where(eq(grants.id, input.grantId));
    if (!grant) throw new NotFound("That grant");
    await tx.delete(grants).where(eq(grants.id, grant.id));
    return grant;
  },
  audit: (_input, grant) => ({
    summary: "Removed a grant",
    recordType: "grant",
    recordId: grant.id,
    recordName: grant.name,
  }),
});
