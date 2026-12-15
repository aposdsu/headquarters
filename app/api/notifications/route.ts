import { now } from "@/server/clock";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import {
  countNotifications,
  filtersFromParams,
  listNotifications,
  PAGE_SIZE,
} from "@/server/notifications/read";
import { getRequestAccess } from "@/server/request";

// What the notifications page asks for as the member scrolls and while it's
// open: the next older batch (`before`), what arrived since a row (`after`),
// and with `counts=1` how many match for the Filter panel. Only the signed-in
// member's own, and only while the notifications feature is on for them.

export async function GET(request: Request) {
  const access = await getRequestAccess();
  if (!access) return new Response("Not signed in", { status: 401 });
  const db = getDb();
  if (!(await isOn(db, "notifications", access))) {
    return new Response("Not found", { status: 404 });
  }
  const params = new URL(request.url).searchParams;
  const filters = filtersFromParams(params);
  const { timeZone } = await getChapterSettings(db);
  const limit = Number(params.get("limit")) || PAGE_SIZE;
  const [list, counts] = await Promise.all([
    listNotifications(db, access.memberId, {
      filters,
      timeZone,
      before: params.get("before") ?? undefined,
      after: params.get("after") ?? undefined,
      limit,
    }),
    params.get("counts") === "1"
      ? countNotifications(db, access.memberId, filters, timeZone)
      : null,
  ]);
  return Response.json(
    { ...list, counts, now: now().toISOString() },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
