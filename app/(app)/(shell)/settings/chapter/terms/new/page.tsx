import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termToCopy } from "@/server/term-source";
import { startsTermsByItself } from "@/server/term-start";
import { listTerms } from "@/server/terms";
import { NoPermission } from "../../../frame";
import { TermForm } from "../term-form";

// Settings › Chapter › Terms › New term.
export const instant = false;
export default async function NewTermPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const db = getDb();
  const [terms, { timeZone }] = await Promise.all([
    listTerms(db),
    getChapterSettings(db),
  ]);
  const from = (await startsTermsByItself(db)) && (await termToCopy(db));
  return (
    <TermForm
      term={null}
      others={terms}
      today={chapterToday(timeZone)}
      canRename
      canChangeDates={can(access, "change-term-dates")}
      usage={[]}
      reviews={await isOn(db, "start-a-term", access)}
      carries={from && from !== "deleted" ? "new" : null}
    />
  );
}
