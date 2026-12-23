import { scanCheckIn } from "@/server/actions/check-in";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// Checks the member in with the pass their scan gave them and where they are.
// A route and not a Server Action, because the browser sends Server Actions
// one at a time: with no signal, a request that never answers would hold up
// trying again.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const input: unknown = await request.json().catch(() => null);
  const result = await scanCheckIn(getDb(), await getRequestActor(), input);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
