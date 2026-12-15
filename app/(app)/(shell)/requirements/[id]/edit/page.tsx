import { notFound } from "next/navigation";
import { formatDuration } from "@/lib/duration";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { currentTerm, getRequirement } from "@/server/requirements";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { RequirementForm } from "../../requirement-form";
import { NeedsJavaScript } from "../../needs-javascript";

// Edit a requirement (DESIGN.md › The requirement form). Only the current
// term's requirements change: a past term's open read only.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

export default async function EditRequirementPage({ params }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  if (!access || !can(access, "set-requirements")) {
    return (
      <Page title="Edit requirement" width="form">
        <NoPermission />
      </Page>
    );
  }
  const { id } = await params;
  const db = getDb();
  const term = await currentTerm(db);
  const r =
    term && /^[0-9a-f-]{36}$/i.test(id)
      ? await getRequirement(db, id, term.id)
      : null;
  if (!r) notFound();
  return (
    <Page title={`Edit ${r.name}`} width="form">
      <NeedsJavaScript />
      <RequirementForm
        newColor={r.color}
        saved={{
          id: r.id,
          name: r.name,
          color: r.color,
          kind: r.kind,
          parts: r.parts.map((name, i) => ({ id: r.partIds[i], name })),
          blockHandCredit: r.blockHandCredit,
          cap:
            r.cap === null
              ? ""
              : r.kind === "hours"
                ? formatDuration(r.cap)
                : String(r.cap),
        }}
      />
    </Page>
  );
}
