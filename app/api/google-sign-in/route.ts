import { getDb } from "@/server/db";
import { isOnForAnyone } from "@/server/features/check";
import { signInAvailable } from "@/server/google/sign-in";

// Whether the sign-in page shows its Google button, and whether Set a new
// password mentions Google sign-in and Google Calendar. Those pages are built
// once and served to everyone, so they can't read the feature switches
// themselves; they ask here. Cached for a minute, as the switch list already is, so a busy
// sign-in page doesn't keep the database awake.
export async function GET(request: Request) {
  // Reading the request stops Next prerendering this route.
  void request.url;
  const db = getDb();
  return Response.json(
    {
      on: await signInAvailable(db),
      calendar: await isOnForAnyone(db, "calendar-reading"),
    },
    { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
  );
}
