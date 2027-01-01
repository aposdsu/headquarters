import { saveEventDraft } from "@/server/actions/event-drafts";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// The new event form's autosave. A route and not a Server Action, because the
// last save happens as the member leaves, and the browser finishes a request
// after the page is gone only when it's asked to (`keepalive`).
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const input: unknown = await request.json().catch(() => null);
  const result = await saveEventDraft(getDb(), await getRequestActor(), input);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
