import { eq } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  featureSwitchAudience,
  featureSwitches,
  groups,
  members,
  positions,
} from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";

// Reading and writing the switch rows, shared by the Feature switches page's
// actions and the developers' command.

export type SwitchState = "off" | "some" | "everyone";
export type Kind = "group" | "position" | "account-type" | "member";
/** One choice of who a switch is on for. */
export type Target = { kind: Kind; id: string };
export type AudienceEntry = Target & { switchName: string; name: string };

const COLUMN = {
  group: "groupId",
  position: "positionId",
  "account-type": "accountTypeId",
  member: "memberId",
} as const;

/** Who each switch is chosen for, with their names. One switch's, or all. */
export async function loadAudience(
  db: Database,
  switchName?: string,
): Promise<AudienceEntry[]> {
  const rows = await db
    .select({
      switchName: featureSwitchAudience.switchName,
      groupId: featureSwitchAudience.groupId,
      positionId: featureSwitchAudience.positionId,
      accountTypeId: featureSwitchAudience.accountTypeId,
      memberId: featureSwitchAudience.memberId,
      group: groups.name,
      position: positions.name,
      type: accountTypes.name,
      member: memberNameColumns,
    })
    .from(featureSwitchAudience)
    .leftJoin(groups, eq(groups.id, featureSwitchAudience.groupId))
    .leftJoin(positions, eq(positions.id, featureSwitchAudience.positionId))
    .leftJoin(
      accountTypes,
      eq(accountTypes.id, featureSwitchAudience.accountTypeId),
    )
    .leftJoin(members, eq(members.id, featureSwitchAudience.memberId))
    .where(
      switchName ? eq(featureSwitchAudience.switchName, switchName) : undefined,
    );
  return rows.map((r): AudienceEntry => {
    const { switchName } = r;
    if (r.groupId) {
      return { switchName, kind: "group", id: r.groupId, name: r.group! };
    }
    if (r.positionId) {
      return {
        switchName,
        kind: "position",
        id: r.positionId,
        name: r.position!,
      };
    }
    if (r.accountTypeId) {
      return {
        switchName,
        kind: "account-type",
        id: r.accountTypeId,
        name: r.type!,
      };
    }
    return {
      switchName,
      kind: "member",
      id: r.memberId!,
      name: r.member ? memberName(r.member) : "?",
    };
  });
}

/**
 * Stores a switch's state and, for "some", replaces who it's on for. Off and
 * everyone leave that list as it was, so going back to some people is easy.
 */
export async function storeSwitch(
  tx: Database,
  change: {
    name: string;
    state: SwitchState;
    targets: Target[];
    at: Date;
    /** Null for the system admin or a developer, who aren't members. */
    memberId: string | null;
  },
): Promise<void> {
  const { name, state, targets, at, memberId } = change;
  const set = { state, changedAt: at, changedByMemberId: memberId };
  await tx
    .insert(featureSwitches)
    .values({ name, ...set })
    .onConflictDoUpdate({ target: featureSwitches.name, set });
  if (state !== "some") return;
  await tx
    .delete(featureSwitchAudience)
    .where(eq(featureSwitchAudience.switchName, name));
  // The same choice twice is one person, group or position.
  const unique = new Map(targets.map((t) => [`${t.kind}:${t.id}`, t]));
  await tx.insert(featureSwitchAudience).values(
    [...unique.values()].map((t) => ({
      switchName: name,
      [COLUMN[t.kind]]: t.id,
    })),
  );
}
