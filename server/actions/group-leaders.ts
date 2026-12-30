import { and, eq, inArray, isNull } from "drizzle-orm";
import { recordAudit, type AuditActor } from "../audit-record.ts";
import type { Database } from "../db/index.ts";
import { groups, positions } from "../db/schema.ts";
import { loadLeaders, saveLeader } from "../group-members.ts";
import { loadPositionNames } from "../position-names.ts";
import { InvalidInput } from "./define.ts";

// Changing who leads a group. Only a live position on the executive board can,
// and the board itself has no leader. Every change is in the audit log,
// whatever caused it: a choice on the group's form, the leading position going,
// or another group becoming the executive board.

export const NOT_ON_BOARD =
  "That position isn't on the executive board anymore. Choose another one.";

/** Refuses a leader that can't lead this group. */
export async function checkCanLead(
  tx: Database,
  group: { isExecutiveBoard: boolean },
  positionId: string,
) {
  const [fits] = await tx
    .select({ id: positions.id })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(
      and(
        eq(positions.id, positionId),
        isNull(positions.deletedAt),
        eq(groups.isExecutiveBoard, true),
      ),
    );
  if (group.isExecutiveBoard || !fits) {
    throw new InvalidInput("ledByPositionId", NOT_ON_BOARD);
  }
}

/** Sets or clears who leads a group from today. Nothing when it's so already. */
export async function setLeader(
  tx: Database,
  by: AuditActor,
  group: { id: string; name: string },
  positionId: string | null,
) {
  const current = (await loadLeaders(tx)).get(group.id) ?? null;
  if (current === positionId) return;
  await saveLeader(tx, group.id, positionId);
  const called = positionId
    ? (await loadPositionNames(tx)).get(positionId)
    : null;
  await recordAudit(tx, by, {
    action: "groups.lead",
    summary: positionId
      ? `Made ${called} the leader of ${group.name}`
      : `Left ${group.name} without a leader`,
    recordType: "group",
    recordId: group.id,
    recordName: group.name,
  });
}

/**
 * Clears every leader that can't lead any more. Call it after anything that
 * deletes a position or changes which group is the executive board.
 */
export async function dropLeadersThatCannot(tx: Database, by: AuditActor) {
  const leaders = await loadLeaders(tx);
  if (leaders.size === 0) return;
  const onBoard = await tx
    .select({ id: positions.id, boardId: groups.id })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(and(eq(groups.isExecutiveBoard, true), isNull(positions.deletedAt)));
  const [board] = await tx
    .select({ id: groups.id })
    .from(groups)
    .where(eq(groups.isExecutiveBoard, true));
  const fits = new Set(onBoard.map((p) => p.id));
  const led = await tx
    .select({ id: groups.id, name: groups.name })
    .from(groups)
    .where(inArray(groups.id, [...leaders.keys()]))
    .orderBy(groups.name);
  for (const group of led) {
    if (group.id === board?.id || !fits.has(leaders.get(group.id)!)) {
      await setLeader(tx, by, group, null);
    }
  }
}
