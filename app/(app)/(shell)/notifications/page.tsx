import { connection } from "next/server";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import {
  NOTIFICATION_CATEGORIES,
  NO_FILTERS,
} from "@/server/notifications/model";
import {
  countNotifications,
  listNotifications,
} from "@/server/notifications/read";
import { getRequestAccess } from "@/server/request";
import { NotificationsView } from "./notifications-view";

// The notifications page (DESIGN.md › Bell and notifications): every
// notification the member has, newest first, as one endless list. The first
// 50 are drawn here, so the page works before its script loads; the rest
// load as the member scrolls. Opening the page while looking at it marks what
// it shows read (notifications-view.tsx).
export const instant = false;

export default async function NotificationsPage() {
  await requireFeature("notifications");
  await connection();
  const access = await getRequestAccess();
  // The shell's layout sends someone who isn't signed in to sign in.
  if (!access) return null;
  const db = getDb();
  const { timeZone } = await getChapterSettings(db);
  const [list, counts] = await Promise.all([
    listNotifications(db, access.memberId, { filters: NO_FILTERS, timeZone }),
    countNotifications(db, access.memberId, NO_FILTERS, timeZone),
  ]);
  return (
    <NotificationsView
      initial={list}
      initialCounts={counts}
      // The blog's kind appears once the blog has its own switch.
      categories={NOTIFICATION_CATEGORIES.filter((c) => c !== "blog")}
      timeZone={timeZone}
      today={chapterToday(timeZone)}
      nowIso={now().toISOString()}
    />
  );
}
