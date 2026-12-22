import { parseFeed } from "@/lib/blog-feed";
import { loadFeed } from "@/server/blog/feed";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getRequestAccess } from "@/server/request";

// What the Blog and an author's page ask for as the member searches, filters
// and scrolls: a batch of post cards, after the ones they have (`after`).

export async function GET(request: Request) {
  const access = await getRequestAccess();
  if (!access) return new Response("Not signed in", { status: 401 });
  const db = getDb();
  if (!(await isOn(db, "blog", access))) {
    return new Response("Not found", { status: 404 });
  }
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(
    await loadFeed(db, access, parseFeed(params), params.after),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
