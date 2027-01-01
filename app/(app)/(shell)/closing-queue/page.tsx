import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { listEventsToClose } from "@/server/closing";
import { getDb } from "@/server/db";
import { canSeeEvent, getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listSuggestions } from "@/server/suggestions";
import { timeAgo } from "@/lib/time-ago";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";
import { closingPage } from "../events/[id]/close/close-data";
import { ClosingScreen } from "../events/[id]/close/closing-screen";
import { SuggestedEvent } from "../events/[id]/suggested-event";
import { TryAgain } from "../requirements/try-again";
import { ClosingQueue, type OpenEvent } from "./queue";

const DAY = 24 * 60 * 60_000;

// The closing queue: ended events waiting to be closed, the oldest first,
// closed events waiting for a second approval, and suggested events waiting
// to go on the calendar. On tablet and desktop a row opens its page in the
// details panel: a suggestion's event page, or the Close event page.
export const instant = false;
export default async function ClosingQueuePage({
  searchParams,
}: PageProps<"/closing-queue">) {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const { event: asked } = await searchParams;
  const openId =
    typeof asked === "string" && /^[0-9a-f-]{36}$/i.test(asked) ? asked : null;
  const [{ toClose, toApprove }, suggestions, { timeZone }] = await Promise.all(
    [
      listEventsToClose(db, access),
      listSuggestions(db, access),
      getChapterSettings(db),
    ],
  );
  // Only an event in one of the boxes opens; any other opens nothing.
  const inBox = (rows: { id: string }[]) => rows.some((e) => e.id === openId);
  const suggested = inBox(suggestions);
  const panel: OpenEvent | null =
    openId && (suggested || inBox(toApprove) || inBox(toClose))
      ? await openEvent(openId, suggested).catch(() => ({
          id: openId,
          title: [...suggestions, ...toApprove, ...toClose].find(
            (e) => e.id === openId,
          )!.title,
          fullPage: suggested ? `/events/${openId}` : `/events/${openId}/close`,
          body: (
            <Flash variant="danger" action={<TryAgain />}>
              Couldn&rsquo;t load this event.
            </Flash>
          ),
        }))
      : null;
  const day = (d: Date) => formatChapterTime(d, timeZone, "EEE, MMM d");
  const today = now().getTime();
  return (
    <Page title="Closing queue" width="full">
      <ClosingQueue
        tabs={can(access, "close-events")}
        suggestions={suggestions.map((e) => ({
          id: e.id,
          title: e.title,
          line: [
            day(e.startsAt),
            !e.allDay && formatChapterTime(e.startsAt, timeZone, "h:mm a"),
            `Suggested by ${e.suggestedBy} ${timeAgo(e.suggestedAt, now())}`,
          ]
            .filter(Boolean)
            .join(" · "),
          credit: e.credit,
        }))}
        toClose={toClose.map((e) => {
          const waited = today - e.endsAt.getTime();
          return {
            id: e.id,
            title: e.title,
            mine: e.mine,
            // An event that ends at midnight ended the day before.
            ended: day(new Date(e.endsAt.getTime() - 1)),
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
        panel={panel}
      />
    </Page>
  );
}

/** The open event's page for the panel; null when it's gone or not theirs. */
async function openEvent(
  id: string,
  suggested: boolean,
): Promise<OpenEvent | null> {
  if (suggested) {
    const access = await getRequestAccess();
    const event = await getEvent(getDb(), id);
    if (!access || !event?.suggestion || !canSeeEvent(access, event)) {
      return null;
    }
    return {
      id,
      title: event.title,
      fullPage: `/events/${id}`,
      body: <SuggestedEvent event={event} access={access} narrow />,
    };
  }
  const page = await closingPage(id);
  if (!page || "forbidden" in page) return null;
  return {
    id,
    title: "Close event",
    fullPage: `/events/${id}/close`,
    body: <ClosingScreen key={page.key} data={page.data} />,
  };
}
