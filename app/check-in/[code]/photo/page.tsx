import { isUuid } from "@/lib/uuid";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import {
  getCheckInSettings,
  checkInRow,
  memberCheckIn,
  waysIn,
  windowOf,
} from "@/server/check-in";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { canSeeEvent, getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { getUploadSettings } from "@/server/storage/files";
import { ScanResult } from "../results";
import { PhotoForm } from "./form";

// Checking in with a photo, for a member who couldn't scan: they take one of
// the place or the group, and whoever closes the event reviews it.

export const metadata: Metadata = {
  robots: { index: false },
};

export const instant = false;

// The title is on the page, not in its metadata: Next.js keeps a page's metadata
// when it turns out not to exist, next to the not-found page's own title.
export default async function PhotoCheckInPage(
  props: PageProps<"/check-in/[code]/photo">,
) {
  const content = await photoContent(props);
  return (
    <>
      <title>Check in with a photo</title>
      {content}
    </>
  );
}

async function photoContent({ params }: PageProps<"/check-in/[code]/photo">) {
  await requireFeature("check-in");
  const [{ code: eventId }, access] = await Promise.all([
    params,
    getRequestAccess(),
  ]);
  if (!access) {
    redirect(`/?next=${encodeURIComponent(`/check-in/${eventId}/photo`)}`);
  }
  if (!isUuid(eventId)) notFound();
  const db = getDb();
  const [row, event, settings, { timeZone }] = await Promise.all([
    checkInRow(db, eventId),
    getEvent(db, eventId),
    getCheckInSettings(db),
    getChapterSettings(db),
  ]);
  if (!row || !event || !canSeeEvent(access, event)) notFound();
  if (!waysIn(settings, row).photo) notFound();

  const clock = (at: Date) => formatChapterTime(at, timeZone, "h:mm a");
  const window = windowOf(row);
  if (event.cancelled || window.state === "closed") {
    return (
      <ScanResult
        result={{ kind: "closed", time: clock(window.closesAt) }}
        eventId={eventId}
      />
    );
  }
  if (window.state === "not-open") {
    return (
      <ScanResult
        result={{ kind: "not-open", time: clock(window.opensAt) }}
        eventId={eventId}
      />
    );
  }
  const at = await memberCheckIn(db, eventId, access.memberId);
  if (at) {
    return (
      <ScanResult
        result={{ kind: "already", time: clock(at) }}
        eventId={eventId}
      />
    );
  }
  if (!settings.withoutSignUp && !event.signedUpIds.includes(access.memberId)) {
    return <ScanResult result={{ kind: "not-signed-up" }} eventId={eventId} />;
  }
  return (
    <PhotoForm eventId={eventId} uploadSettings={await getUploadSettings(db)} />
  );
}
