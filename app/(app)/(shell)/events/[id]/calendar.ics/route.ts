import { eventIcs } from "@/server/add-to-calendar";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getActor } from "@/server/actions/actor";
import { loadAccess } from "@/server/permissions/check";

// "Apple, Outlook or another app" in Add to calendar: the event as a
// one-event file the member's calendar app opens. Signed-in members only,
// while events are on for them.

export async function GET(
  request: Request,
  { params }: RouteContext<"/events/[id]/calendar.ics">,
) {
  const db = getDb();
  // Not through the page's lookup, which sends someone signed out to sign in:
  // this link downloads, so the sign-in page would be saved as the file. An
  // error makes the download fail.
  const actor = await getActor(request.headers, db);
  const access = actor && (await loadAccess(db, actor.memberId));
  if (!access) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !(await isOn(db, "events", access))) {
    return new Response("Not found", { status: 404 });
  }
  const file = await eventIcs(db, id);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.text, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
