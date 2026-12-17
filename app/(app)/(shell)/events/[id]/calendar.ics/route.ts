import { eventIcs } from "@/server/add-to-calendar";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getRequestAccess } from "@/server/request";

// "Apple, Outlook or another app" in Add to calendar: the event as a
// one-event file the member's calendar app opens. Signed-in members only,
// while events are on for them.

export async function GET(
  _request: Request,
  { params }: RouteContext<"/events/[id]/calendar.ics">,
) {
  const access = await getRequestAccess();
  if (!access) return new Response("Not signed in", { status: 401 });
  const db = getDb();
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
