import { Suspense } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { memberTimeline } from "@/server/actions/timeline";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { TimelineBox, TimelineFrame } from "./timeline-box";

/** A member's timeline on their profile, with its own loading state. */
export function MemberTimeline(props: {
  memberId: string;
  firstName: string;
  managesRoster: boolean;
}) {
  return (
    <Suspense
      fallback={
        <TimelineFrame>
          <div aria-busy>
            <SkeletonRows />
          </div>
        </TimelineFrame>
      }
    >
      <Loaded {...props} />
    </Suspense>
  );
}

async function Loaded({
  memberId,
  firstName,
  managesRoster,
}: {
  memberId: string;
  firstName: string;
  managesRoster: boolean;
}) {
  const db = getDb();
  const [timeline, { timeZone }] = await Promise.all([
    getRequestActor().then((actor) => memberTimeline(db, actor, { memberId })),
    getChapterSettings(db),
  ]);
  if (!timeline.ok) return null;
  return (
    <TimelineBox
      memberId={memberId}
      firstName={firstName}
      terms={timeline.data}
      canAddNotes={managesRoster}
      today={chapterToday(timeZone)}
    />
  );
}
