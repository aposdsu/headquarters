import { getActor } from "@/server/actions/actor";
import { getDb } from "@/server/db";
import { messagesPeople } from "@/server/messages/people";

// Everyone Messages is on for, for names and photos in chats. A tab asks once
// and keeps it for an hour, so showing chats never reads the database.

export async function GET(request: Request) {
  const db = getDb();
  const actor = await getActor(request.headers, db);
  if (!actor) return Response.json({ error: "not-signed-in" }, { status: 401 });
  const people = await messagesPeople(db, actor);
  if (!people) return Response.json({ error: "not-found" }, { status: 404 });
  return Response.json(
    { people },
    { headers: { "Cache-Control": "private, max-age=3600" } },
  );
}
