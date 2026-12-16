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
import { getRequestAccess, getRequestActor } from "@/server/request";
import {
  chapterTypes,
  getRequirement,
  listTargets,
  listTerms,
  requirementTermIds,
} from "@/server/requirements";
import { Page } from "../../../_shell/page-frame";
import { amountFigure, KIND_WORDS, outsideCreditLine } from "../figures";
import { AdjustmentsBox } from "./adjust";
import { loadAdjustable, loadAdjustments } from "./adjustments";
import { RequirementTabs } from "./tabs";

// One requirement: its header and the Required amounts tab (what each
// account type owes, and members adjusted one by one). Progress and Credit
// aren't shown yet. It's for officers who can set requirements: anyone else
// gets not found, so an adjustment's reason never reaches them.
export const instant = false;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ term?: string }>;
};

export default async function RequirementPage({ params, searchParams }: Props) {
  await requireFeature("requirements");
  const [access, actor] = await Promise.all([
    getRequestAccess(),
    getRequestActor(),
  ]);
  if (!access || !actor || !can(access, "set-requirements")) notFound();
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
  const editable = term.isCurrent;

  const [types, targets, adjustments, members] = await Promise.all([
    chapterTypes(db),
    listTargets(db, r.id, r.termId),
    loadAdjustments(db, actor, r),
    editable ? loadAdjustable(db, r) : [],
  ]);
  const names = new Map(types.map((t) => [t.id, t.name]));
  const requirement = { id: r.id, name: r.name, kind: r.kind };

  return (
    <Page
      title={r.name}
      width="list"
      actions={
        editable && (
          <Link
            href={`/requirements/${r.id}/edit`}
            className={buttonClass("default", "control", "max-md:hidden")}
          >
            <Pencil aria-hidden />
            Edit
          </Link>
        )
      }
    >
      {/* Phones have the page's buttons in a row under the header. */}
      {editable && (
        <Link
          href={`/requirements/${r.id}/edit`}
          className={buttonClass("default", "control", "mb-4 w-full md:hidden")}
        >
          <Pencil aria-hidden />
          Edit
        </Link>
      )}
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

      <div className="mt-4">
        <RequirementTabs value="required-amounts" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <section className="self-start overflow-hidden rounded-md border border-border-default">
          <header className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
            <h2 className={TYPE.itemTitle}>By account type</h2>
            {editable && (
              <Link
                href={`/requirements/${r.id}/edit#targets`}
                className="relative ml-auto text-link before:absolute before:inset-x-0 before:top-1/2 before:min-h-11 before:-translate-y-1/2 hover:underline lg:before:hidden pointer-coarse:before:block"
              >
                Edit amounts
              </Link>
            )}
          </header>
          <ul>
            {targets.length === 0 && (
              // Placeholder copy, not yet worded by the designer.
              <li className="px-4 py-3 text-fg-muted">
                The chapter has no account types yet.
              </li>
            )}
            {targets.map((t) => (
              <li
                key={t.accountTypeId}
                className="flex items-baseline gap-2 border-t border-border-muted px-4 py-3 first:border-0"
              >
                <span className="min-w-0 flex-1">
                  {names.get(t.accountTypeId)}
                </span>
                {t.amount === null ? (
                  <span className="text-fg-muted">Doesn&apos;t owe it</span>
                ) : (
                  <span className="tabular-nums">
                    {amountFigure(r.kind, t.amount)}
                    {t.fromAccountTypeId &&
                      `, from ${names.get(t.fromAccountTypeId)}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
        <AdjustmentsBox
          requirement={requirement}
          adjustments={adjustments}
          members={members}
          editable={editable}
        />
      </div>
    </Page>
  );
}
