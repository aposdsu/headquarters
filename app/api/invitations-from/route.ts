import { readInvitationsFrom } from "@/server/actions/import-people";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// What the import and update pages ask for when the officer comes back to
// them. A route, not a Server Action: those run one at a time, so a slow
// answer would hold up the Import button.

export async function GET() {
  const result = await readInvitationsFrom(
    getDb(),
    await getRequestActor(),
    {},
  );
  if (!result.ok) {
    return new Response("Not found", {
      status: result.error === "not-signed-in" ? 401 : 404,
    });
  }
  return Response.json(result.data, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
