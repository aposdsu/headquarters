import { savePreference } from "@/server/actions/preferences";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// Saves the Events page's sidebars: whether the filters are hidden and both
// widths, kept on the member's account. A route and not a Server Action,
// because the last save can happen as the member reloads or leaves, and the
// browser finishes a request after the page is gone only when it's asked to
// (`keepalive`).
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const value: unknown = await request.json().catch(() => null);
  const result = await savePreference(getDb(), await getRequestActor(), {
    name: "events-sidebars",
    value,
  });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
