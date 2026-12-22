import { saveBlogDraft } from "@/server/actions/blog";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The editor's autosave. A route and not a Server Action, because the last
// save happens as the member leaves, and the browser finishes a request after
// the page is gone only when it's asked to (`keepalive`).
export async function POST(request: Request) {
  const input: unknown = await request.json().catch(() => null);
  const result = await saveBlogDraft(getDb(), await getRequestActor(), input);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
