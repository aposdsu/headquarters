import { getActor } from "@/server/actions/actor";
import { getDb } from "@/server/db";
import { ServiceUnavailable } from "@/server/messages/service";
import { messagesToken } from "@/server/messages/token";
import { isSameOrigin } from "@/server/same-origin";

// What a member's browser needs to connect to the messages service. Finds the
// member as every action does, so an ended session, someone removed and
// someone who must set up two-step sign-in get none.

const answer = (body: object, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return answer({ error: "forbidden" }, 403);
  const db = getDb();
  const actor = await getActor(request.headers, db);
  if (!actor) return answer({ error: "not-signed-in" }, 401);
  try {
    const token = await messagesToken(db, actor);
    return token ? answer(token) : answer({ error: "not-found" }, 404);
  } catch (error) {
    if (!(error instanceof ServiceUnavailable)) throw error;
    return answer({ error: "unavailable" }, 503);
  }
}
