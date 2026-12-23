import Link from "next/link";
import { notFound } from "next/navigation";
import { formatTime } from "@/lib/times";
import {
  carpoolsOver,
  droppedBy,
  listCars,
  standingOf,
  stoppedDriverName,
} from "@/server/carpools";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { canSeeEvent, getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { loadNamesOrFormer } from "@/server/members/name";
import { loadPhotoUrls } from "@/server/members/photos";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NeedsJavaScript } from "../../needs-javascript";
import { Carpools, OfferButton, type CarView, type Person } from "./carpools";

// An event's carpools: members signed up offer to drive with seats for
// riders, and others signed up take a seat. Everyone who can see the event
// sees the cars.
export const instant = false;

export default async function CarpoolsPage({
  params,
}: PageProps<"/events/[id]/carpools">) {
  await requireFeature("carpools");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !access) notFound();
  const db = getDb();
  const event = await getEvent(db, id);
  // Nobody can sign up for a suggested event, so it has no carpools.
  if (!event || event.suggestion || !canSeeEvent(access, event)) notFound();

  const viewer = access.memberId;
  const [cars, dropper, { timeZone }] = await Promise.all([
    listCars(db, id),
    droppedBy(db, id, viewer),
    getChapterSettings(db),
  ]);
  const people = cars.flatMap((c) => [c.driverId, ...c.riderIds]);
  const [names, photos] = await Promise.all([
    loadNamesOrFormer(db, people),
    loadPhotoUrls(db, people, "small"),
  ]);
  const person = (memberId: string): Person => {
    const n = names.get(memberId);
    return {
      id: memberId,
      name: n?.name ?? "",
      initials: n?.initials ?? "",
      photo: photos.get(memberId) ?? null,
    };
  };
  const standing = standingOf(cars, viewer, dropper);
  const signedUp = event.signedUpIds.includes(viewer);
  const mine = (c: { driverId: string; riderIds: string[] }) =>
    c.driverId === viewer || c.riderIds.includes(viewer);
  const views: CarView[] = [...cars]
    // The member's own car first, then the most seats left.
    .sort(
      (a, b) => Number(mine(b)) - Number(mine(a)) || b.seatsLeft - a.seatsLeft,
    )
    .map((c) => ({
      driver: person(c.driverId),
      seats: c.seats,
      seatsLeft: c.seatsLeft,
      leavingFrom: c.leavingFrom,
      leavingAt: c.leavingAt,
      leaving: leavingLine(c.leavingFrom, c.leavingAt),
      riders: c.riderIds.map(person),
    }));
  const over = carpoolsOver(event);
  const canOffer =
    !over &&
    signedUp &&
    (standing.kind === "none" || standing.kind === "dropped");
  return (
    <Page
      title="Carpools"
      width="list"
      phoneActionsRow
      actions={canOffer && <OfferButton eventId={id} />}
      sub={
        <Link href={`/events/${id}`} className="text-fg-muted hover:underline">
          {event.title} ·{" "}
          {formatChapterTime(event.starts, timeZone, "EEE, MMM d, h:mm a")}
        </Link>
      }
    >
      <NeedsJavaScript />
      <Carpools
        eventId={id}
        viewer={viewer}
        signedUp={signedUp}
        canOffer={canOffer}
        over={over}
        droppedBy={
          standing.kind === "dropped" && dropper
            ? await stoppedDriverName(db, dropper)
            : null
        }
        cars={views}
      />
    </Page>
  );
}

/** "Leaving from Aztec Student Union lot at 1:30 PM", or whichever half was given. */
function leavingLine(from: string | null, at: number | null): string | null {
  if (from && at !== null) return `Leaving from ${from} at ${formatTime(at)}`;
  if (from) return `Leaving from ${from}`;
  // Placeholder copy, not yet worded by the designer.
  if (at !== null) return `Leaving at ${formatTime(at)}`;
  return null;
}
