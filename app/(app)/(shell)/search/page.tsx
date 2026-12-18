import { asc, isNull } from "drizzle-orm";
import { canSeeCalendar } from "@/server/audience";
import { listCalendars } from "@/server/calendars";
import { getDb } from "@/server/db";
import { accountTypes } from "@/server/db/schema";
import { getRequestAccess } from "@/server/request";
import {
  DEFAULT_TYPES,
  search,
  SEARCH_TYPES,
  SORTS,
  type SearchType,
  type Sort,
} from "@/server/search";
import { Page } from "../../_shell/page-frame";
import { SearchResults } from "./results";

// The Search results page: /search?q=budget&types=members,groups,events,pages.
// The address holds the query, the types, the sort and the filters, so Back
// and a shared link show the same results. Only what the member may see.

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
      ? [...DEFAULT_TYPES]
      : SEARCH_TYPES.filter((t) => typesParam.split(",").includes(t));
  const sort: Sort = SORTS.find((s) => s === one("sort")) ?? "best";
  const statusParam = one("status");
  // Member status applies only while Members is on: a filter whose types are
  // all off stops applying.
  const status =
    types.includes("members") && statusParam && UUID.test(statusParam)
      ? statusParam
      : undefined;

  // Events' filters apply while Events is on, as Member status does.
  const dateParam = one("date");
  const date =
    types.includes("events") &&
    (dateParam === "30d" || dateParam === "term" || dateParam === "last-term")
      ? dateParam
      : undefined;
  const calendarParam = one("calendar");
  const calendar =
    types.includes("events") && calendarParam && UUID.test(calendarParam)
      ? calendarParam
      : undefined;

  const access = await getRequestAccess();
  // The shell's layout sends someone who isn't signed in to sign in.
  if (!access) return null;
  const db = getDb();
  const [groups, statuses, calendars] = await Promise.all([
    // Every type, so an off type's choice still shows its count.
    search(db, access, {
      q,
      types: SEARCH_TYPES,
      sort,
      status,
      date,
      calendar,
    }),
    db
      .select({ id: accountTypes.id, name: accountTypes.name })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt))
      .orderBy(asc(accountTypes.name)),
    listCalendars(db),
  ]);

  return (
    <Page title="Search" width="list">
      <SearchResults
        q={q}
        types={types}
        sort={sort}
        filters={{
          status: status ?? "",
          date: dateParam ?? "",
          calendar: calendarParam ?? "",
        }}
        groups={groups}
        statuses={statuses}
        calendars={calendars
          .filter((c) => canSeeCalendar(access, c))
          .map((r) => ({ id: r.id, name: r.name }))}
      />
    </Page>
  );
}
