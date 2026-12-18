import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listGroupEmails } from "@/server/group-email";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { SentList } from "./sent-list";

// Group email: every email officers have sent to a chosen group, newest
// first, and the way to write a new one.
export const instant = false;

export default async function GroupEmailPage() {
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
  const [emails, { timeZone }] = await Promise.all([
    listGroupEmails(db, access),
    getChapterSettings(db),
  ]);
  return (
    <SentList
      emails={emails.map((e) => ({
        id: e.id,
        subject: e.subject,
        to: e.to,
        sentBy: e.sentBy,
        day: formatChapterTime(e.sentAt, timeZone, "EEE, MMM d"),
        when: formatChapterTime(e.sentAt, timeZone, "EEE, MMM d, h:mm a"),
        covered: e.recipients + e.skippedCount,
        sent: e.sent,
        sending: e.sent < e.recipients,
        skipped: e.skippedCount,
      }))}
    />
  );
}
