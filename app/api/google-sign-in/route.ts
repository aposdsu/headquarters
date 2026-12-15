import { getDb } from "@/server/db";
import { signInAvailable } from "@/server/google/sign-in";

// Whether the sign-in page shows its Google button. The page is built once and
// served to everyone, so it can't read the feature switch itself; it asks
// here. Cached for a minute, as the switch list already is, so a busy
// sign-in page doesn't keep the database awake.
export async function GET(request: Request) {
  // Reading the request stops Next prerendering this route.
  void request.url;
  return Response.json(
    { on: await signInAvailable(getDb()) },
    { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
  );
}
