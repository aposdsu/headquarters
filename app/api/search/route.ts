import { getDb } from "@/server/db";
import { getRequestAccess } from "@/server/request";
import { search, SEARCH_TYPES, type SearchType } from "@/server/search";

// What the Search dialog shows as the member types: the first 5 results of
// each type that's on, with each type's full count. Only for a signed-in
// member, and only what they may see (server/search.ts).

const PER_GROUP = 5;

export async function GET(request: Request) {
  const access = await getRequestAccess();
  if (!access) return new Response("Not signed in", { status: 401 });
  const params = new URL(request.url).searchParams;
  const q = (params.get("q") ?? "").slice(0, 100);
  const types = (params.get("types") ?? "")
    .split(",")
    .filter((t): t is SearchType => SEARCH_TYPES.includes(t as SearchType));
  const groups = await search(getDb(), access, { q, types });
  return Response.json(
    groups.map((g) => ({ ...g, rows: g.rows.slice(0, PER_GROUP) })),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
