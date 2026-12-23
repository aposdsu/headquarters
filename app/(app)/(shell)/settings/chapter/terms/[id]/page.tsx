import { notFound } from "next/navigation";
import { z } from "zod";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { termUsage } from "@/server/actions/terms";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listTerms } from "@/server/terms";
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
  const [terms, { timeZone }] = await Promise.all([
    listTerms(db),
    getChapterSettings(db),
  ]);
  const term = terms.find((t) => t.id === id);
  if (!term) notFound();
  return (
    <TermForm
      // The page can be kept for going back to: once the term has changed, by
      // another term taking the current mark, say, the form starts again.
      key={[term.name, term.startsOn, term.endsOn, term.isCurrent].join()}
      term={term}
      others={terms.filter((t) => t !== term)}
      today={chapterToday(timeZone)}
      canRename={canRename}
      canChangeDates={canChangeDates}
      usage={await termUsage(db, term.id)}
    />
  );
}
