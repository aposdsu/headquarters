import { listAnnouncements } from "@/server/announcements";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { AnnouncementsList } from "./announcements-list";

// Announcements: what the member may read, newest first, the same for
// everyone. Writing them is on Manage announcements.
export const instant = false;

export default async function AnnouncementsPage() {
  await requireFeature("announcements");
  const access = await getRequestAccess();
  // The shell's layout sends someone who isn't signed in to sign in.
  if (!access) return null;
  const db = getDb();
  const [{ timeZone }, views] = await Promise.all([
    getChapterSettings(db),
    listAnnouncements(db, access.memberId, {}),
  ]);
  return (
    <Page title="Announcements" width="list">
      <AnnouncementsList
        views={views}
        nowIso={now().toISOString()}
        timeZone={timeZone}
        empty="No announcements."
      />
    </Page>
  );
}
