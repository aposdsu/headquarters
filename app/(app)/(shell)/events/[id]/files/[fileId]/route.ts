import { getDb } from "@/server/db";
import { storedEventFile } from "@/server/event-files";
import { canSeeEvent, getEvent } from "@/server/events";
import { isOn } from "@/server/features/check";
import { getRequestAccess } from "@/server/request";
import { signDownload } from "@/server/storage/client";

// Opens an event's uploaded file through a link that lasts an hour, made
// fresh on every visit, for a member who can see the event.

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(
  _request: Request,
  { params }: RouteContext<"/events/[id]/files/[fileId]">,
) {
  const { id, fileId } = await params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(id) || !uuid.test(fileId)) return notFound();
  const access = await getRequestAccess();
  const db = getDb();
  if (!access || !(await isOn(db, "events", access))) return notFound();
  const event = await getEvent(db, id);
  if (!event || !canSeeEvent(access, event)) return notFound();
  const file = await storedEventFile(db, id, fileId);
  if (!file) return notFound();
  return new Response(null, {
    status: 302,
    headers: {
      Location: await signDownload(file.bucket, file.key),
      "Cache-Control": "private, no-store",
    },
  });
}
