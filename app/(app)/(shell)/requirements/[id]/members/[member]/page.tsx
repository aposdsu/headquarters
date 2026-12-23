import Link from "next/link";
import { notFound } from "next/navigation";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { memberProgress } from "@/server/progress";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { currentTerm, getRequirement, listTerms } from "@/server/requirements";
import { Page } from "../../../../../_shell/page-frame";
import { Box } from "../../../../groups/parts";
import { amountFigure } from "../../../figures";
import { ProgressRows } from "../../../progress-rows";
import { AdjustButton } from "../../adjust";
import { loadAdjustable, loadAdjustments } from "../../adjustments";

// One member on one requirement, for officers who can set requirements: what
// they owe this term, from their account type or an adjustment, the reason for
// it, and their progress. Anyone else gets not found. Their credit isn't shown
// yet.
export const instant = false;

type Props = {
  params: Promise<{ id: string; member: string }>;
  searchParams: Promise<{ term?: string }>;
};

const UUID = /^[0-9a-f-]{36}$/i;

export default async function MemberRequirementPage({
  params,
  searchParams,
}: Props) {
  await requireFeature("requirements");
  const [access, actor] = await Promise.all([
    getRequestAccess(),
    getRequestActor(),
  ]);
  if (!access || !actor || !can(access, "set-requirements")) notFound();
  const [{ id, member: memberId }, { term: asked }] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!UUID.test(id) || !UUID.test(memberId)) notFound();
  const db = getDb();
  const [terms, now] = await Promise.all([listTerms(db), currentTerm(db)]);
  const term = terms.find((t) => t.id === asked) ?? now;
  const r = term ? await getRequirement(db, id, term.id) : null;
  if (!term || !r) notFound();
  const [[member], [adjusted], progress] = await Promise.all([
    loadAdjustable(db, r, [memberId]),
    loadAdjustments(db, actor, r, memberId),
    memberProgress(db, { memberId, termId: term.id }),
  ]);
  if (!member) notFound();
  const row = progress.filter((p) => p.requirementId === r.id);
  const editable = term.isCurrent;
  const termQuery = editable ? "" : `&term=${term.id}`;

  return (
    <Page title={member.name} width="list">
      <p className={cn("-mt-2 mb-4 text-fg-muted", TYPE.small)}>
        <Link
          href={`/requirements/${r.id}?tab=required-amounts${termQuery}`}
          className="text-link hover:underline"
        >
          {r.name}
        </Link>{" "}
        · {term.name}
      </p>
      {/* The facts come first on phones and sit on the right on desktop. */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="max-w-[320px] lg:order-2">
          <section className="rounded-md border border-border-default p-4">
            {adjusted ? (
              <>
                <p>
                  Adjusted to{" "}
                  <strong className="tabular-nums">
                    {amountFigure(r.kind, adjusted.amount)}
                  </strong>
                </p>
                <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                  Set by {adjusted.setBy ?? "a former member"} ·{" "}
                  {adjusted.setOn}
                </p>
                <p className="mt-1">{adjusted.reason}</p>
              </>
            ) : member.base === null ? (
              // Placeholder copy, not yet worded by the designer.
              <p>Doesn&apos;t owe it this term</p>
            ) : (
              <>
                <p>
                  Required{" "}
                  <strong className="tabular-nums">
                    {amountFigure(r.kind, member.base)}
                  </strong>
                </p>
                {member.baseFrom && (
                  <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                    From {member.baseFrom}
                  </p>
                )}
              </>
            )}
          </section>
          {editable && (
            <div className="mt-2">
              <AdjustButton
                requirement={{ id: r.id, name: r.name, kind: r.kind }}
                member={member}
                existing={
                  adjusted
                    ? { amount: adjusted.amount, reason: adjusted.reason }
                    : undefined
                }
              />
            </div>
          )}
        </div>
        {row.length > 0 && (
          <Box title="Progress">
            <ProgressRows rows={row} own={false} />
          </Box>
        )}
      </div>
    </Page>
  );
}
