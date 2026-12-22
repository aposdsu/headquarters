import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { linkKind } from "@/lib/locations";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import {
  checkInRow,
  getCheckInSettings,
  readScan,
  waysIn,
} from "@/server/check-in";
import { getDb } from "@/server/db";
import { getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { getRequestActor } from "@/server/request";
import { ScanResult } from "./results";
import { ScanForm } from "./scan";

// The page the organiser's QR code opens. A current code gives the member a
// short-lived pass of their own; they then share their location to check in.
// An old, changed or made-up code is refused, and outside check-in's window
// the page says when it opens or closed.

export const metadata: Metadata = {
  // The address holds the code, so no page it links to sees it.
  referrer: "no-referrer",
  robots: { index: false },
};

export const instant = false;

// The title is on the page, not in its metadata: Next.js keeps a page's metadata
// when it turns out not to exist, next to the not-found page's own title.
export default async function ScanPage(props: PageProps<"/check-in/[code]">) {
  const content = await scanContent(props);
  return (
    <>
      <title>Check in</title>
      {content}
    </>
  );
}

async function scanContent({ params }: PageProps<"/check-in/[code]">) {
  await requireFeature("check-in");
  const [{ code }, actor] = await Promise.all([params, getRequestActor()]);
  if (!actor) redirect(`/?next=${encodeURIComponent(`/check-in/${code}`)}`);
  const db = getDb();
  const [scan, { timeZone }] = await Promise.all([
    readScan(db, actor.memberId, decodeURIComponent(code)),
    getChapterSettings(db),
  ]);
  const clock = (at: Date) => formatChapterTime(at, timeZone, "h:mm a");
  switch (scan.state) {
    case "off":
      notFound();
    case "expired":
      return <ScanResult result={{ kind: "expired" }} eventId={null} />;
    case "closed":
      return (
        <ScanResult
          result={{ kind: "closed", time: clock(scan.closesAt) }}
          eventId={scan.eventId}
        />
      );
    case "not-open":
      return (
        <ScanResult
          result={{ kind: "not-open", time: clock(scan.opensAt) }}
          eventId={scan.eventId}
        />
      );
    case "ready": {
      const [event, row, settings] = await Promise.all([
        getEvent(db, scan.eventId),
        checkInRow(db, scan.eventId),
        getCheckInSettings(db),
      ]);
      if (!row) notFound();
      const ways = waysIn(settings, row);
      // A place, not a call link: "Check in to Beach cleanup at Mission Bay".
      const place =
        event?.locations.find((l) => !linkKind(l.text))?.text ?? null;
      return (
        <ScanForm
          eventId={scan.eventId}
          title={scan.title}
          place={place}
          pass={scan.pass}
          online={ways.online}
          photo={ways.photo}
          timeZone={timeZone}
        />
      );
    }
  }
}
