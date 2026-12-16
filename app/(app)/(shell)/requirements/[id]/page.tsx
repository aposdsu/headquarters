import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { RequirementLabel } from "@/components/requirement-label";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { handCreditByMember, listCredits } from "@/server/credit";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { loadRoster } from "@/server/members/roster";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import {
  getRequirement,
  listTerms,
  requirementTermIds,
} from "@/server/requirements";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { KIND_WORDS, outsideCreditLine } from "../figures";
import { NeedsJavaScript } from "../needs-javascript";
import { AddCredit, CreditTab } from "./credit";

// One requirement: its header and its Credit tab. There are no Progress or
// Required amounts tabs yet. Officers with "Set requirements" or "Add credit
// by hand" see it; only a current term's requirement can be changed.
export const instant = false;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ term?: string }>;
};

export default async function RequirementPage({ params, searchParams }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  const sets = Boolean(access && can(access, "set-requirements"));
  const adds = Boolean(access && can(access, "add-credit-by-hand"));
  if (!access || (!sets && !adds)) {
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
  const canAdd = adds && term.isCurrent;
  const viewer = canAdd ? await getRequestViewer() : null;
  const [credits, { timeZone }, roster] = await Promise.all([
    listCredits(db, { requirementId: r.id, termId: term.id }),
    getChapterSettings(db),
    viewer ? loadRoster(db, viewer) : null,
  ]);
  const requirement = {
    id: r.id,
    name: r.name,
    color: r.color,
    kind: r.kind,
    cap: r.cap,
    parts: r.partIds.map((id, i) => ({ id, name: r.parts[i] })),
  };
  // Their own row is shown but can't be chosen: nobody adds their own credit.
  const members = (roster?.members ?? []).map((m) => {
    const me = m.id === access.memberId;
    return {
      id: m.id,
      name: m.name,
      initials: m.initials,
      detail: me
        ? "You can't add credit for yourself."
        : [m.pnmClass, m.status?.name].filter(Boolean).join(" · "),
      disabled: me,
    };
  });

  return (
    <Page
      title={r.name}
      width="list"
      phoneActionsRow
      actions={
        term.isCurrent &&
        (sets || (canAdd && !r.blockHandCredit)) && (
          <>
            {sets && (
              <Link
                href={`/requirements/${r.id}/edit`}
                className={buttonClass("default")}
              >
                <Pencil aria-hidden />
                Edit
              </Link>
            )}
            {canAdd && !r.blockHandCredit && (
              <AddCredit
                requirement={requirement}
                members={members}
                handSoFar={handCreditByMember(credits)}
                meId={access.memberId}
              />
            )}
          </>
        )
      }
    >
      <NeedsJavaScript />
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
      <CreditTab
        requirement={requirement}
        credits={credits.map(({ createdAt, ...c }) => ({
          ...c,
          date: formatChapterTime(createdAt, timeZone, "MMM d"),
        }))}
        blocked={r.blockHandCredit}
        canDelete={canAdd}
        meId={access.memberId}
      />
    </Page>
  );
}
