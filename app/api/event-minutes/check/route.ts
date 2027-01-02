import { checkMinutesLink } from "@/server/actions/event-minutes";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// What the Link minutes dialog finds out about a link as it's pasted. A route
// and not a Server Action, because the browser sends Server Actions one at a
// time: a check that never answers would hold up the check of the link pasted
// over it.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const input: unknown = await request.json().catch(() => null);
  const result = await checkMinutesLink(
    getDb(),
    await getRequestActor(),
    input,
  );
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
