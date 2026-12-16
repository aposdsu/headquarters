import { nextRequirementColor } from "@/lib/requirement-colors";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { chapterTypes, listRequirements } from "@/server/requirements";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { RequirementForm } from "../requirement-form";
import { NeedsJavaScript } from "../needs-javascript";

// New requirement, for the current term.
export const instant = false;

export default async function NewRequirementPage() {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  if (!access || !can(access, "set-requirements")) {
    return (
      <Page title="New requirement" width="form">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [requirements, types] = await Promise.all([
    listRequirements(db),
    chapterTypes(db),
  ]);
  const colors = requirements.map((r) => r.color);
  return (
    <Page title="New requirement" width="form">
      <NeedsJavaScript />
      <RequirementForm newColor={nextRequirementColor(colors)} types={types} />
    </Page>
  );
}
