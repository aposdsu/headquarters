import Link from "next/link";
import { KeptPage } from "@/components/kept-page";
import { Flash } from "@/components/ui/flash";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listGroups } from "@/server/groups";
import { getRequestAccess } from "@/server/request";
import { leaders, setupFinished } from "@/server/setup";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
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
          />
        )}
      </Page>
    </KeptPage>
  );
}
