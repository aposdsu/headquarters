import { getActor } from "@/server/actions/actor";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { dateToView } from "@/server/messages/event-chats";
import { loadAccess } from "@/server/permissions/check";

// "View event" in a chat that serves all of a repeating event's dates: the next
// date the member may see, or the last once they've all passed.

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(
  request: Request,
  { params }: RouteContext<"/events/series/[id]">,
) {
  const db = getDb();
  const { id } = await params;
  const actor = await getActor(request.headers, db);
  const access = actor && (await loadAccess(db, actor.memberId));
  const eventId =
    access &&
    UUID.test(id) &&
    (await isOn(db, "events", access)) &&
    (await isOn(db, "messages", access))
      ? await dateToView(db, access, id)
      : null;
  // With none to show, the calendar asks someone signed out to sign in.
  return new Response(null, {
    status: 307,
    headers: { Location: eventId ? `/events/${eventId}` : "/events" },
  });
}
