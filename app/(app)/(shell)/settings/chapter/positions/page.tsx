import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { KeptPage } from "@/components/kept-page";
import { Flash } from "@/components/ui/flash";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { listGroups } from "@/server/groups";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { leaders } from "@/server/setup";
import { NoPermission } from "../../frame";
import { PositionsForm } from "./positions-form";

// Settings › Chapter › Treasurer and President: which positions HQ treats as
// each. Both are picked, never guessed from a name.
export const instant = false;

export default async function PositionsSettingsPage() {
  await connection();
  const [db, access] = [getDb(), await getRequestAccess()];
  if (!access || !(await isOn(db, "chapter-setup", access))) notFound();
  if (!can(access, "change-permissions")) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  const groups = await listGroups(db, null);
  const { treasurer, president } = await leaders(db, groups);

  if (groups.every((g) => g.positions.length === 0)) {
    return (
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
    );
  }

  const saved = {
    treasurer: treasurer?.id ?? "",
    president: president?.id ?? "",
  };
  const version = `${saved.treasurer}:${saved.president}`;
  return (
    <KeptPage version={version}>
      {!treasurer && (
        <Flash variant="attention" className="mb-4">
          <span className="block">No position is the Treasurer.</span>
          <span className="block">
            Choose one so What I owe tells members who to pay.
          </span>
        </Flash>
      )}
      <p className="mb-4 text-sm text-fg-muted">
        The executive board is marked on its group, in{" "}
        <Link href="/groups" className="text-link underline">
          Groups and positions
        </Link>
        .
      </p>
      <PositionsForm
        key={version}
        groups={groups.map((g) => ({
          id: g.id,
          name: g.name,
          positions: g.positions.map((p) => ({ id: p.id, name: p.called })),
        }))}
        saved={saved}
      />
    </KeptPage>
  );
}
