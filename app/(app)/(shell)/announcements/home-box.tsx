import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { listAnnouncements } from "@/server/announcements";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { reportBlockError } from "@/server/home-block-errors";
import { getRequestAccess } from "@/server/request";
import { Box, MutedRow } from "../groups/parts";
import { TryAgain } from "../requirements/try-again";
import { AnnouncementRow } from "./announcement-row";

/** Home's Announcements box: the newest three the member may read, text only. */
export async function AnnouncementsBox() {
  const access = await getRequestAccess();
  const db = getDb();
  if (!access || !(await isOn(db, "announcements", access))) return null;
  let timeZone: string;
  let views: Awaited<ReturnType<typeof listAnnouncements>>;
  try {
    [{ timeZone }, views] = await Promise.all([
      getChapterSettings(db),
      listAnnouncements(db, access.memberId, { limit: 3 }),
    ]);
  } catch (error) {
    reportBlockError(error);
    // Only this box failed: the rest of Home still works.
    return (
      <Box title="Announcements">
        <li className="p-4">
          <Flash variant="danger" action={<TryAgain />}>
            Couldn&rsquo;t load announcements.
          </Flash>
        </li>
      </Box>
    );
  }
  const at = now();
  return (
    <Box title="Announcements">
      {views.length === 0 ? (
        <MutedRow>No announcements.</MutedRow>
      ) : (
        views.map((v) => (
          <AnnouncementRow
            key={v.id}
            view={v}
            now={at}
            timeZone={timeZone}
            brief
          />
        ))
      )}
      <li className="border-t border-border-muted">
        <Link
          href="/announcements"
          aria-label="See all announcements"
          className={cn(
            "flex items-center justify-between px-4 py-2.5 text-link focus-inside hover:bg-control-hover",
            TYPE.body,
          )}
        >
          See all
          <ChevronRight aria-hidden className="size-4 text-fg-muted" />
        </Link>
      </li>
    </Box>
  );
}
