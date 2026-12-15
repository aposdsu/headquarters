import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/db";
import { termUsage } from "@/server/actions/terms";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getTerm, listTerms } from "@/server/terms";
import { NoPermission } from "../../../frame";
import { TermForm } from "../term-form";

// Settings › Chapter › Terms › one term.
export const instant = false;
export default async function TermPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("chapter-setup");
  const { id } = await params;
  const access = await getRequestAccess();
  const canRename = !!access && can(access, "change-chapter-settings");
  const canChangeDates = !!access && can(access, "change-term-dates");
  if (!canRename && !canChangeDates) return <NoPermission />;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const term = await getTerm(db, id);
  if (!term) notFound();
  const current = (await listTerms(db)).find((t) => t.isCurrent);
  return (
    <TermForm
      term={term}
      currentName={current?.name ?? null}
      canRename={canRename}
      canChangeDates={canChangeDates}
      usage={await termUsage(db, term.id)}
    />
  );
}
