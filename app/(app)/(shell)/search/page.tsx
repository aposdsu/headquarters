import { asc, isNull } from "drizzle-orm";
import { getDb } from "@/server/db";
import { accountTypes } from "@/server/db/schema";
import { getRequestAccess } from "@/server/request";
import {
  search,
  SEARCH_TYPES,
  SORTS,
  type SearchType,
  type Sort,
} from "@/server/search";
import { Page } from "../../_shell/page-frame";
import { SearchResults } from "./results";

// The Search results page (DESIGN.md › Screens designed so far › Search
// results page): /search?q=budget&types=members,groups,events,pages. The
// address holds the query, the types, the sort and the filters, so Back and
// a shared link show the same results. Only what the member may see.

// It reads who's signed in, so it renders on the server for each request.
export const instant = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value : undefined;
  };
  const q = (one("q") ?? "").slice(0, 100);
  const typesParam = one("types");
  const types: SearchType[] =
    typesParam === undefined
      ? [...SEARCH_TYPES]
      : SEARCH_TYPES.filter((t) => typesParam.split(",").includes(t));
  const sort: Sort = SORTS.find((s) => s === one("sort")) ?? "best";
  const statusParam = one("status");
  // Member status applies only while Members is on (DESIGN.md: a field whose
  // types are all off stops applying).
  const status =
    types.includes("members") && statusParam && UUID.test(statusParam)
      ? statusParam
      : undefined;

  const access = await getRequestAccess();
  // The shell's layout sends someone who isn't signed in to sign in.
  if (!access) return null;
  const db = getDb();
  const [groups, statuses] = await Promise.all([
    // Every type, so an off type's choice still shows its count.
    search(db, access, { q, types: SEARCH_TYPES, sort, status }),
    db
      .select({ id: accountTypes.id, name: accountTypes.name })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt))
      .orderBy(asc(accountTypes.name)),
  ]);

  return (
    <Page title="Search" width="list">
      <SearchResults
        q={q}
        types={types}
        sort={sort}
        filters={{
          status: status ?? "",
          // Events' filters: kept in the address now, applied by the events
          // ticket along with events' results.
          date: one("date") ?? "",
          calendar: one("calendar") ?? "",
        }}
        groups={groups}
        statuses={statuses}
      />
    </Page>
  );
}
