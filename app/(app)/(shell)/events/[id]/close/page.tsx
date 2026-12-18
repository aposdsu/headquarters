import { notFound } from "next/navigation";
import { creditWords } from "@/lib/closing-words";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getClosingList, membersCredited } from "@/server/closing";
import { getDb } from "@/server/db";
import { canSeeEvent, getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { NeedsJavaScript } from "../../needs-javascript";
import { ClosingScreen } from "./closing-screen";

// Closing an event: the closer decides who attended, one list for everyone
// signed up or checked in, then closes it. While the chapter asks for a
// second approval, the organiser or someone else who can close events
// approves it here too.
export const instant = false;

export default async function CloseEventPage({
  params,
}: PageProps<"/events/[id]/close">) {
  await requireFeature("events");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !access) notFound();
  const db = getDb();
  const list = await getClosingList(db, access, id);
  if (!list) notFound();
  if (list === "forbidden") {
    // Someone who may see the event but not close it; anyone else is told
    // it doesn't exist, as on the event page.
    const event = await getEvent(db, id);
    if (!event || !canSeeEvent(access, event)) notFound();
    return (
      <Page title={event.title} width="list">
        <NoPermission />
      </Page>
    );
  }
  const [{ timeZone, closeNeedsApproval }, credited] = await Promise.all([
    getChapterSettings(db),
    // Chair credit is given at the close even while it waits for approval.
    list.event.state !== "open" ? membersCredited(db, id) : 0,
  ]);
  const day = (at: Date) => formatChapterTime(at, timeZone, "EEE, MMM d");
  const { event } = list;
  const attending = list.credits.filter((c) => c.kind === "attending");
  const credit = creditWords(attending, list.requirements);
  const closed =
    event.closedAt && event.closedByName
      ? `Closed ${day(event.closedAt)} by ${event.closedByName}`
      : event.closedAt
        ? `Closed ${day(event.closedAt)}`
        : null;
  return (
    <>
      <NeedsJavaScript />
      <ClosingScreen
        // A fresh start whenever the event closes, waits or reopens.
        key={`${event.state}:${event.closedAt?.getTime() ?? ""}`}
        data={{
          eventId: event.id,
          title: event.title,
          state: event.state,
          dateLine: credit
            ? `${day(event.starts)} · Credit: ${credit}`
            : day(event.starts),
          closedLine:
            closed && event.approvedAt && event.approvedByName
              ? `${closed} · Approved ${day(event.approvedAt)} by ${event.approvedByName}`
              : closed,
          closedBy:
            event.closedAt && event.closedByName
              ? { name: event.closedByName, day: day(event.closedAt) }
              : null,
          credited,
          needsApproval: closeNeedsApproval,
          canClose: list.canClose && !event.cancelled,
          canApprove: list.canApprove,
          credits: list.credits,
          mainRequirementId: list.mainRequirementId,
          requirements: list.requirements,
          rows: list.rows.map((r) => ({
            memberId: r.memberId,
            name: r.name,
            initials: r.initials,
            photoUrl: r.photoUrl,
            happened: r.happened,
            checkedIn: r.checkIn !== null,
            checkInPhotoUrl: r.checkInPhotoUrl,
            decision: r.decision,
            amounts: r.amounts,
            drove: r.drove,
            offeredToDrive: r.offeredToDrive,
            chairCredit: r.chairCredit,
          })),
        }}
      />
    </>
  );
}
