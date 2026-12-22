import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { checkInScreen } from "@/server/actions/check-in";
import { getCheckInSettings } from "@/server/check-in";
import { getDb } from "@/server/db";
import { eventSignUps } from "@/server/db/schema";
import { canEditEvent, getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { pickerMembers } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { profileViewer } from "@/server/profile-fields";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { CheckInScreen, type Person } from "./screen";

// The organiser's check-in screen: the changing QR code members scan while
// check-in is open, checking people in by hand at any time, and who has
// checked in. Only the organiser, the event's chairs and anyone who can close
// events open it.
export const instant = false;

export default async function CheckInPage({
  params,
}: PageProps<"/events/[id]/check-in">) {
  await requireFeature("check-in");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !access) notFound();
  const db = getDb();
  const first = await checkInScreen(db, access, { eventId: id });
  if (!first.ok && first.error === "forbidden") {
    return (
      <Page title="Check-in" width="list">
        <NoPermission />
      </Page>
    );
  }
  if (!first.ok) notFound();

  const [settings, event] = await Promise.all([
    getCheckInSettings(db),
    getEvent(db, id),
  ]);
  // A code on the organiser's screen can't be scanned over a call.
  const noTypedCode =
    first.data.state === "open" && first.data.online && !first.data.code?.typed;
  const signedUpIds = (
    await db
      .select({ memberId: eventSignUps.memberId })
      .from(eventSignUps)
      .where(
        and(eq(eventSignUps.eventId, id), isNull(eventSignUps.cancelledAt)),
      )
  ).map((s) => s.memberId);
  const names = await loadMemberNames(db, signedUpIds);
  const signedUp: Person[] = signedUpIds.flatMap((memberId) => {
    const n = names.get(memberId);
    return n ? { id: memberId, name: n.name, initials: n.initials } : [];
  });
  // With checking in without signing up on, anyone in the chapter can be
  // found and checked in.
  const others: Person[] = settings.withoutSignUp
    ? (
        await profileViewer(db, access).then((viewer) =>
          pickerMembers(db, viewer),
        )
      )
        .filter((m) => !signedUpIds.includes(m.id))
        .map((m) => ({ id: m.id, name: m.name, initials: m.initials }))
    : [];
  return (
    <Page
      title={first.data.title}
      width="list"
      sub={
        first.data.state === "open"
          ? `Check-in closes at ${first.data.closes}`
          : first.data.state === "closed"
            ? // Placeholder copy, not yet worded by the designer.
              `Check-in closed at ${first.data.closes}`
            : // Placeholder copy, not yet worded by the designer.
              `Check-in opens at ${first.data.opens}`
      }
    >
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          The check-in screen needs JavaScript. Turn it on in your browser to
          show the code and check people in.
        </p>
      </noscript>
      {noTypedCode && (
        <Flash
          variant="attention"
          className="mb-6 noscript:hidden"
          action={
            event &&
            canEditEvent(access, event) && (
              <Link
                href={`/events/${id}/edit`}
                className={buttonClass("default", "small")}
              >
                Edit event
              </Link>
            )
          }
        >
          Nobody can scan this over a call. Turn on the typed code in Edit
          event, or check people in by hand.
        </Flash>
      )}
      <CheckInScreen
        eventId={id}
        initial={first.data}
        signedUp={signedUp}
        others={others}
      />
    </Page>
  );
}
