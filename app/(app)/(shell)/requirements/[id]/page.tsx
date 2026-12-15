import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { RequirementLabel } from "@/components/requirement-label";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import {
  getRequirement,
  listTerms,
  requirementTermIds,
} from "@/server/requirements";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { KIND_WORDS, outsideCreditLine } from "../figures";

// One requirement (DESIGN.md › One requirement): its header for now. The
// Progress, Credit and Required amounts tabs come with progress, credit
// added by hand (#89) and required amounts (#88).
export const instant = false;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ term?: string }>;
};

export default async function RequirementPage({ params, searchParams }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  if (!access || !can(access, "set-requirements")) {
    return (
      <Page title="Requirement" width="list">
        <NoPermission />
      </Page>
    );
  }
  const [{ id }, { term: asked }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const [termIds, terms] = await Promise.all([
    requirementTermIds(db, id),
    listTerms(db),
  ]);
  // The term asked for, else the current one, else the latest it was set for.
  const current = terms.find((t) => t.isCurrent);
  const termId =
    termIds.find((t) => t === asked) ??
    termIds.find((t) => t === current?.id) ??
    termIds[0];
  const r = termId ? await getRequirement(db, id, termId) : null;
  if (!r) notFound();
  const term = terms.find((t) => t.id === termId)!;
  const cap = outsideCreditLine(r);

  return (
    <Page
      title={r.name}
      width="list"
      actions={
        term.isCurrent && (
          <Link
            href={`/requirements/${r.id}/edit`}
            className={buttonClass("default")}
          >
            <Pencil aria-hidden />
            Edit
          </Link>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <RequirementLabel color={r.color}>{r.name}</RequirementLabel>
        <span className={cn("text-fg-muted", TYPE.small)}>
          {[KIND_WORDS[r.kind], term.name, cap].filter(Boolean).join(" · ")}
        </span>
      </div>
      {r.parts.length > 0 && (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          Parts: {r.parts.join(", ")}
        </p>
      )}
    </Page>
  );
}
