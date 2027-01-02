import { saveCalendarView } from "@/server/actions/calendar-view";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// Saves the calendar view the member picked. A route and not a Server Action,
// because a Server Action waits behind the page change it started and can
// land after a reload; this request goes out at once, and with `keepalive` the
// browser finishes it even as the page goes away.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const value: unknown = await request.json().catch(() => null);
  const result = await saveCalendarView(
    getDb(),
    await getRequestActor(),
    value,
  );
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
