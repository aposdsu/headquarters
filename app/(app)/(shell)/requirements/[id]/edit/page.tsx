import { isUuid } from "@/lib/uuid";
import { and, eq } from "drizzle-orm";
import { KeptPage } from "@/components/kept-page";
import { getDb } from "@/server/db";
import { credits } from "@/server/db/schema";
import { requireFeature } from "@/server/features/page";
import { notFoundOrKept } from "@/server/kept-page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import {
  chapterTypes,
  currentTerm,
  getRequirement,
  ownTargets,
} from "@/server/requirements";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { RequirementForm } from "../../requirement-form";
import { NeedsJavaScript } from "../../needs-javascript";
import { amountText } from "../../figures";

// Edit a requirement. Only the current
// term's requirements change: a past term's open read only.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

export default async function EditRequirementPage({ params }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  if (!access || !can(access, "set-requirements")) {
    return (
      <KeptPage lost="not-allowed">
        <Page title="Edit requirement" width="form">
          <NoPermission />
        </Page>
      </KeptPage>
    );
  }
  const { id } = await params;
  const db = getDb();
  const term = await currentTerm(db);
  const r = term && isUuid(id) ? await getRequirement(db, id, term.id) : null;
  if (!r) return notFoundOrKept();
  const [types, own, handCredits] = await Promise.all([
    chapterTypes(db),
    ownTargets(db, r.id, r.termId),
    db.$count(
      credits,
      and(eq(credits.requirementId, r.id), eq(credits.source, "hand")),
    ),
  ]);
  const saved = {
    id: r.id,
    name: r.name,
    color: r.color,
    kind: r.kind,
    parts: r.parts.map((name, i) => ({ id: r.partIds[i], name })),
    blockHandCredit: r.blockHandCredit,
    cap: r.cap === null ? "" : amountText(r.kind, r.cap),
    hasHandCredit: handCredits > 0,
    targets: Object.fromEntries(
      [...own].map(([typeId, amount]) => [typeId, amountText(r.kind, amount)]),
    ),
  };
  const version = JSON.stringify(saved);
  return (
    <KeptPage version={version}>
      <Page title={`Edit ${r.name}`} width="form">
        <NeedsJavaScript />
        <RequirementForm
          newColor={r.color}
          types={types}
          // Starts again from what's saved when that changes.
          key={version}
          saved={saved}
        />
      </Page>
    </KeptPage>
  );
}
