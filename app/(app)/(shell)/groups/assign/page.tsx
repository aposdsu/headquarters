import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listGroups, pickerMembers } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { getRequestAccess } from "@/server/request";
import { whoCarriesOn } from "@/server/term-start";
import { listTerms, termForToday } from "@/server/terms";
import { heldElsewhere } from "@/server/transitions";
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
  const { timeZone, showEndedPositions } = await getChapterSettings(db);
  const day = chapterToday(timeZone);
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
  const positions = groups.flatMap((g) => g.positions);
  const [elsewhere, holders] = await Promise.all([
    term
      ? heldElsewhere(
          db,
          term.id,
          positions.map((p) => p.id),
        )
      : {},
    loadMemberNames(
      db,
      positions.flatMap((p) => p.holderIds),
    ),
  ]);
  const offered = new Set(members.map((m) => m.id));
  const unlisted = [...holders.values()]
    .filter((m) => !offered.has(m.id))
    .map((m) => ({ ...m, detail: "" }));
  return (
    <Page title="Assign positions" width="form">
      {term ? (
        <AssignForm
          // A new term starts the form again from what's saved.
          key={term.id}
          term={{ id: term.id, name: term.name }}
          started={term.startsOn <= day}
          running={term.startsOn <= day && day <= term.endsOn}
          showsEnded={showEndedPositions}
          elsewhere={elsewhere}
          carriesOn={await whoCarriesOn(db, term.id)}
          unlisted={unlisted}
          terms={terms.map((t) => ({ id: t.id, name: t.name }))}
          groups={groups.filter((g) => g.positions.length > 0)}
          members={members}
        />
      ) : (
        <p className="text-fg-muted">
          {can(access, "change-chapter-settings")
            ? "Add a term first, in Settings, under Terms."
            : "There's no term yet. An admin adds one in Settings, under Terms."}
        </p>
      )}
    </Page>
  );
}
