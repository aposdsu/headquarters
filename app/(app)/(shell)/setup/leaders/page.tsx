import Link from "next/link";
import { KeptPage } from "@/components/kept-page";
import { Flash } from "@/components/ui/flash";
import { getDb, type Database } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import {
  executiveBoardChange,
  leading,
  listGroups,
  type GroupRow,
} from "@/server/groups";
import { lostLeaders } from "@/server/group-form";
import { loadMemberNames } from "@/server/members/name";
import { getRequestAccess } from "@/server/request";
import { leaders, setupFinished } from "@/server/setup";
import { termForToday } from "@/server/terms";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import type { BoardChange } from "../../groups/board-rows";
import { LeadersForm } from "./leaders-form";

// The checklist's own step: which group is the executive board, and which
// positions are the Treasurer and the President. All are picked, never guessed
// from a name.
export const instant = false;

export default async function LeadersPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access?.isAdmin) {
    return (
      <KeptPage lost="not-allowed">
        <Page title="Executive board and Treasurer" width="form">
          <NoPermission />
        </Page>
      </KeptPage>
    );
  }
  const db = getDb();
  const groups = await listGroups(db, null);
  const [{ board, treasurer, president }, finished] = await Promise.all([
    leaders(db, groups),
    setupFinished(db),
  ]);
  const withPositions = groups.filter((g) => g.positions.length > 0);
  const changes = await boardChanges(db, groups, board?.id);

  return (
    <KeptPage>
      <Page title="Executive board and Treasurer" width="form">
        {withPositions.length === 0 ? (
          <Flash
            variant="attention"
            action={
              <Link href="/groups" className="text-link">
                Groups and positions
              </Link>
            }
          >
            Add groups and positions first.
          </Flash>
        ) : (
          <LeadersForm
            groups={groups.map((g) => ({
              id: g.id,
              name: g.name,
              positions: g.positions.map((p) => ({ id: p.id, name: p.called })),
            }))}
            groupId={board?.id ?? ""}
            positionId={treasurer?.id ?? ""}
            presidentPositionId={president?.id ?? ""}
            finished={finished}
            changes={changes}
          />
        )}
      </Page>
    </KeptPage>
  );
}

/**
 * What choosing each other group as the executive board would change, for those
 * where a group would lose its leader: that's asked before it saves.
 */
async function boardChanges(
  db: Database,
  groups: GroupRow[],
  boardId: string | undefined,
): Promise<Record<string, BoardChange>> {
  const [members, term] = [await leading(db), await termForToday(db)];
  if (members.leaders.size === 0) return {};
  const changes: Record<string, BoardChange> = {};
  for (const group of groups) {
    if (group.id === boardId) continue;
    const lost = await lostLeaders(db, groups, members, group.id);
    if (!lost.lines.length && !lost.stops.length) continue;
    const officers = term
      ? await executiveBoardChange(db, group.id, term.id)
      : { stopIds: [], startIds: [] };
    const names = await loadMemberNames(db, [
      ...officers.stopIds,
      ...officers.startIds,
    ]);
    const named = (ids: string[]) =>
      ids.flatMap((id) => names.get(id)?.name ?? []).sort();
    changes[group.id] = {
      stop: named(officers.stopIds),
      start: named(officers.startIds),
      lost,
    };
  }
  return changes;
}
