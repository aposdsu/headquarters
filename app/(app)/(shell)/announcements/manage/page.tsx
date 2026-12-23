import {
  listAnnouncements,
  listScheduledAnnouncements,
} from "@/server/announcements";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { ManageView } from "./manage-view";

// Manage announcements: where people with "Post announcements" write,
// schedule, edit and delete them. ?tab=scheduled opens the Scheduled tab.
export const instant = false;

export default async function ManageAnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireFeature("announcements");
  const access = await getRequestAccess();
  if (!access || !can(access, "post-announcements")) {
    return (
      <Page title="Announcements" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const actor = { memberId: access.memberId };
  const [{ timeZone }, posted, scheduled, { tab }] = await Promise.all([
    getChapterSettings(db),
    listAnnouncements(db, access.memberId, { managing: true }),
    listScheduledAnnouncements(db, actor),
    searchParams,
  ]);
  return (
    <ManageView
      posted={posted}
      scheduled={scheduled}
      startTab={tab === "scheduled" ? "scheduled" : "posted"}
      nowIso={now().toISOString()}
      timeZone={timeZone}
    />
  );
}
