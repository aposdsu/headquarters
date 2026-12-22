import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listGroups, pickerMembers } from "@/server/groups";
import { can } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { getRequestAccess } from "@/server/request";
import { listTerms, termForToday } from "@/server/terms";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { AssignForm } from "./assign-form";

// Assign positions: every position's holders for one term, saved together.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function AssignPage({ searchParams }: Props) {
  await requireFeature("groups-and-positions");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-groups-and-positions")) {
    return (
      <Page title="Assign positions" width="form">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [{ term: asked }, terms, today] = await Promise.all([
    searchParams,
    listTerms(db),
    termForToday(db),
  ]);
  const term =
    terms.find((t) => t.id === asked) ?? terms.find((t) => t.id === today?.id);
  const [groups, members] = await Promise.all([
    term ? listGroups(db, term.id) : [],
    profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
  ]);
  return (
    <Page title="Assign positions" width="form">
      {term ? (
        <AssignForm
          // A new term starts the form again from what's saved.
          key={term.id}
          term={{ id: term.id, name: term.name }}
          isThisTerm={term.id === today?.id}
          terms={terms.map((t) => ({ id: t.id, name: t.name }))}
          groups={groups.filter((g) => g.positions.length > 0)}
          members={members}
        />
      ) : (
        // Placeholder copy, not yet worded by the designer.
        <p className="text-fg-muted">
          There are no terms yet. Add one in Settings, under Terms.
        </p>
      )}
    </Page>
  );
}
