import { getTaskFileLink } from "@/server/actions/files";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getRequestAccess, getRequestActor } from "@/server/request";

// Opens a file sent with a task's form through a link that lasts an hour, made
// fresh on every visit, for the member who sent it and the people who approve
// answers.

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(
  _request: Request,
  { params }: RouteContext<"/tasks/[id]/files/[fileId]">,
) {
  const { id, fileId } = await params;
  const access = await getRequestAccess();
  const db = getDb();
  if (!access || !(await isOn(db, "form-builder", access))) return notFound();
  const link = await getTaskFileLink(db, await getRequestActor(), id, {
    fileId,
  });
  if (!link.ok) return notFound();
  return new Response(null, {
    status: 302,
    headers: {
      Location: link.data.url,
      "Cache-Control": "private, no-store",
    },
  });
}
