"use server";

import { listAccountTypes } from "@/server/account-types";
import { getDb } from "@/server/db";
import { allIn, mapIn } from "@/server/in-turn";
import { isOn } from "@/server/features/check";
import { listGroups, pickerMembers } from "@/server/groups";
import { can } from "@/server/permissions/check";
import { PERMISSIONS } from "@/server/permissions/list";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { eq } from "drizzle-orm";
import { grants } from "@/server/db/schema";
import { audiences, holderKey, listRoles } from "@/server/roles";
import { listTerms, termForToday } from "@/server/terms";

// What the Assign a role dialog needs, read when it opens: it's on many pages,
// and most visits never open it.

const LABEL = new Map<string, string>(
  PERMISSIONS.map((p) => [p.name, p.label]),
);

export type GiveRoleChoice = {
  kind: "account-type" | "group" | "position" | "member";
  id: string;
  name: string;
  /** A position's name where its group isn't shown. */
  called?: string;
  initials: string;
  /** A member's "PNM class · status". */
  detail?: string;
  /** A position's group. */
  groupName?: string;
};

export type GiveRoleOptions = {
  roles: { id: string; name: string; allows: string[] }[];
  terms: { id: string; name: string }[];
  termId: string;
  choices: GiveRoleChoice[];
  /** People each choice covers, by term id, then by "kind:id". */
  reach: Record<string, Record<string, number>>;
};

export async function readGiveRoleOptions(): Promise<GiveRoleOptions | null> {
  const access = await getRequestAccess();
  const viewer = await getRequestViewer();
  if (!access || !viewer || !can(access, "assign-roles")) return null;
  const db = getDb();
  if (!(await isOn(db, "roles-and-grants", access))) return null;
  const [roles, terms, today, groups, types, people] = await allIn(db, [
    () => listRoles(db),
    () => listTerms(db),
    () => termForToday(db),
    () => listGroups(db, null),
    () => listAccountTypes(db),
    () => pickerMembers(db, viewer),
  ]);
  const reach = Object.fromEntries(
    await mapIn(db, terms, async (t) => {
      const counts = await audiences(db, t.id);
      return [
        t.id,
        Object.fromEntries([...counts].map(([k, ids]) => [k, ids.length])),
      ] as const;
    }),
  );
  return {
    roles: roles.map((r) => ({
      id: r.id,
      name: r.name,
      allows: r.permissions.map((p) => LABEL.get(p) ?? p),
    })),
    terms: terms.map((t) => ({ id: t.id, name: t.name })),
    termId: today?.id ?? terms[0]?.id ?? "",
    choices: [
      ...types.map((t) => ({
        kind: "account-type" as const,
        id: t.id,
        name: t.name,
        initials: "",
      })),
      ...groups.map((g) => ({
        kind: "group" as const,
        id: g.id,
        name: g.name,
        initials: "",
      })),
      ...groups.flatMap((g) =>
        g.positions.map((p) => ({
          kind: "position" as const,
          id: p.id,
          name: p.name,
          called: p.called,
          initials: "",
          groupName: g.name,
        })),
      ),
      ...people.map((m) => ({
        kind: "member" as const,
        id: m.id,
        name: m.name,
        initials: m.initials,
        detail: m.detail,
      })),
    ],
    reach,
  };
}

/** How many people a grant reaches, for the question before it's removed. Null when it isn't found or isn't theirs to see. */
export async function readGrantCover(grantId: string): Promise<number | null> {
  const access = await getRequestAccess();
  if (!access || !can(access, "assign-roles")) return null;
  const db = getDb();
  const [grant] = await db
    .select({
      termId: grants.termId,
      groupId: grants.groupId,
      positionId: grants.positionId,
      accountTypeId: grants.accountTypeId,
      memberId: grants.memberId,
    })
    .from(grants)
    .where(eq(grants.id, grantId));
  if (!grant) return null;
  if (grant.memberId) return 1;
  const holder = grant.groupId
    ? { kind: "group" as const, id: grant.groupId }
    : grant.positionId
      ? { kind: "position" as const, id: grant.positionId }
      : { kind: "account-type" as const, id: grant.accountTypeId! };
  return (
    (await audiences(db, grant.termId)).get(holderKey(holder))?.length ?? 0
  );
}
