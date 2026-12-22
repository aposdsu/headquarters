import { eventIcs } from "@/server/add-to-calendar";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getActor } from "@/server/actions/actor";
import { loadAccess } from "@/server/permissions/check";

// "Apple, Outlook or another app" in Add to calendar: the event as a
// one-event file the member's calendar app opens. Signed-in members only,
// while events are on for them.

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(
  request: Request,
  { params }: RouteContext<"/events/[id]/calendar.ics">,
) {
  const db = getDb();
  const { id } = await params;
  const actor = await getActor(request.headers, db);
  const access = actor && (await loadAccess(db, actor.memberId));
  const file =
    access && UUID.test(id) && (await isOn(db, "events", access))
      ? await eventIcs(db, id)
      : null;
  // The event's page asks someone signed out to sign in and opens again
  // afterwards, or says the event is no longer available.
  if (!file) {
    return new Response(null, {
      status: 307,
      headers: { Location: `/events/${encodeURIComponent(id)}` },
    });
  }
  return new Response(file.text, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
