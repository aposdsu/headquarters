import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { listEventsToClose } from "@/server/closing";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { ClosingQueue } from "./queue";

const DAY = 24 * 60 * 60_000;

// The closing queue: ended events waiting to be closed, the oldest first,
// and closed events waiting for a second approval.
export const instant = false;
export default async function ClosingQueuePage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const [{ toClose, toApprove }, { timeZone }] = await Promise.all([
    listEventsToClose(db, access),
    getChapterSettings(db),
  ]);
  const day = (d: Date) => formatChapterTime(d, timeZone, "EEE, MMM d");
  const today = now().getTime();
  return (
    <Page title="Closing queue" width="list">
      <ClosingQueue
        tabs={can(access, "close-events")}
        toClose={toClose.map((e) => {
          const waited = today - e.endsAt.getTime();
          return {
            id: e.id,
            title: e.title,
            mine: e.mine,
            ended: day(e.endsAt),
            waitedDays: Math.floor(waited / DAY),
            // The chapter's goal is to close within a week.
            overdue: waited > 7 * DAY,
            onList: e.onList,
            sentAttendance: e.sentAttendance,
            credit: e.credit,
          };
        })}
        toApprove={toApprove.map((e) => ({
          id: e.id,
          title: e.title,
          closed: day(e.closedAt),
          closedBy: e.closedBy,
          approved: e.approved,
          rejected: e.rejected,
          credit: e.credit,
        }))}
      />
    </Page>
  );
}
