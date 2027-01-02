import { saveBlogDraft } from "@/server/actions/blog";
import { getDb } from "@/server/db";
import { getEditorPost } from "@/server/blog/read";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// The editor's autosave. A route and not a Server Action, because the last
// save happens as the member leaves, and the browser finishes a request after
// the page is gone only when it's asked to (`keepalive`).
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const input: unknown = await request.json().catch(() => null);
  const db = getDb();
  const result = await saveBlogDraft(db, await getRequestActor(), input);
  const headers = { "Cache-Control": "no-store" };
  if (!result.ok || !result.data.newer) {
    return Response.json(result, { headers });
  }
  // It was changed somewhere else since: the editor switches to that copy.
  const access = await getRequestAccess();
  const post = access && (await getEditorPost(db, access, result.data.id));
  return Response.json({ ...result, post }, { headers });
}
