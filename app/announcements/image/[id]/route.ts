import { isUuid } from "@/lib/uuid";
import { announcementImageUrl } from "@/server/announcements";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// An announcement's image, for a member who may read the announcement. It
// sends them on to a short-lived link to the file, so an open page's image
// never goes stale. While the feature is off, there's none.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await getRequestActor();
  if (!actor) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  const url = isUuid(id)
    ? await announcementImageUrl(getDb(), actor.memberId, id)
    : null;
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "private, no-store" },
  });
}
