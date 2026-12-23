import { redirect } from "next/navigation";
import { lastPageQuery, readPaging } from "@/lib/paging";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { countGroupEmails, listGroupEmails } from "@/server/group-email";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { SentList } from "./sent-list";

// Group email: every email officers have sent to a chosen group, newest
// first, and the way to write a new one.
export const instant = false;

export default async function GroupEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; size?: string; show?: string }>;
}) {
  await requireFeature("group-email");
  const access = await getRequestAccess();
  if (!access || !can(access, "email-a-group")) {
    return (
      <Page title="Group email" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const query = await searchParams;
  const paging = readPaging(query);
  const [emails, total, { timeZone }] = await Promise.all([
    listGroupEmails(db, access, paging),
    countGroupEmails(db, access),
    getChapterSettings(db),
  ]);
  const last = lastPageQuery(query, paging, total);
  if (last) redirect(`/group-email${last}`);
  return (
    <SentList
      total={total}
      offset={paging.offset}
      size={paging.size}
      emails={emails.map((e) => ({
        id: e.id,
        subject: e.subject,
        to: e.to,
        sentBy: e.sentBy,
        day: formatChapterTime(e.sentAt, timeZone, "EEE, MMM d"),
        when: formatChapterTime(e.sentAt, timeZone, "EEE, MMM d, h:mm a"),
        covered: e.recipients + e.skippedCount,
        sent: e.sent,
        sending: e.sending,
        skipped: e.skippedCount,
      }))}
    />
  );
}
