import { isUuid } from "@/lib/uuid";
import { connection } from "next/server";
import { Flash } from "@/components/ui/flash";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import {
  NOTIFICATION_CATEGORIES,
  NO_FILTERS,
} from "@/server/notifications/model";
import {
  countNotifications,
  getNotification,
  listNotifications,
} from "@/server/notifications/read";
import { getRequestAccess } from "@/server/request";
import { TryAgain } from "../requirements/try-again";
import { NotificationsView, type OpenNotification } from "./notifications-view";
import { PANEL_THING, PANEL_TITLE, panelBody } from "./panel-body";
import { panelTarget } from "./panel-target";

// The notifications page: every notification the member has, newest first, as
// one endless list. The first 50 are drawn here, so the page works before its
// script loads; the rest load as the member scrolls. Opening the page while
// looking at it marks what it shows read (notifications-view.tsx). On tablet
// and desktop a notification about one record opens that record's page in
// the details panel.
export const instant = false;

export default async function NotificationsPage({
  searchParams,
}: PageProps<"/notifications">) {
  await requireFeature("notifications");
  await connection();
  const access = await getRequestAccess();
  // The shell's layout sends someone who isn't signed in to sign in.
  if (!access) return null;
  const db = getDb();
  const { timeZone } = await getChapterSettings(db);
  const { notification: asked } = await searchParams;
  const openId = typeof asked === "string" && isUuid(asked) ? asked : null;
  const [list, counts, blog, opened] = await Promise.all([
    listNotifications(db, access.memberId, { filters: NO_FILTERS, timeZone }),
    countNotifications(db, access.memberId, NO_FILTERS, timeZone),
    isOn(db, "blog", access),
    // Only the member's own, and only one that opens in the panel.
    openId ? getNotification(db, access.memberId, openId) : null,
  ]);
  const target = opened ? panelTarget(opened.href) : null;
  let panel: OpenNotification | null = null;
  if (opened?.href && target) {
    const { title, body } = await panelBody(target).catch(() => ({
      title: PANEL_TITLE[target.kind],
      body: (
        <Flash variant="danger" action={<TryAgain />}>
          Couldn&rsquo;t load this {PANEL_THING[target.kind]}.
        </Flash>
      ),
    }));
    panel = { id: opened.id, title, fullPage: opened.href, body };
  }
  return (
    <NotificationsView
      initial={list}
      initialCounts={counts}
      categories={NOTIFICATION_CATEGORIES.filter((c) => c !== "blog" || blog)}
      timeZone={timeZone}
      today={chapterToday(timeZone)}
      nowIso={now().toISOString()}
      panel={panel}
    />
  );
}
