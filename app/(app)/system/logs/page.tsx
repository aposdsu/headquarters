import { connection } from "next/server";
import { isLogTab, type LogTab } from "@/lib/log-columns";
import { timeZoneSummary } from "@/lib/time-zones";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import {
  adminsForFilter,
  openEntry,
  readLogs,
  type LogQuery,
} from "@/server/logs/read";
import { requireSystemPage } from "@/server/system-page-access";
import { LogsView } from "./logs-view";

// Everything the app records, for system admins: read when the page opens or
// its search and filters change, never on a timer. The tab, search, filters,
// page and open entry are in the address, so a view can be sent to someone.
export const instant = false;

const PAGE = 50;

const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v : "";
const oneOf = <T extends string>(list: readonly T[], v: string) =>
  list.find((x) => x === v);

export default async function LogsPage({
  searchParams,
}: PageProps<"/system/logs">) {
  await requireSystemPage();
  await connection();
  const params = await searchParams;
  const db = getDb();
  const tab: LogTab = isLogTab(one(params.tab))
    ? (one(params.tab) as LogTab)
    : "all";
  const query: LogQuery = {
    tab,
    search: one(params.q).slice(0, 200),
    status: one(params.status),
    person: one(params.person),
    dates: oneOf(["today", "7d", "30d", "custom"], one(params.dates)) ?? "any",
    from: one(params.from),
    to: one(params.to),
    dir: one(params.dir) === "asc" ? "asc" : "desc",
  };
  const page = Math.max(1, Number(one(params.page)) || 1);
  const entry = one(params.entry);
  const { timeZone } = await getChapterSettings(db);
  const [read, people, opened] = await Promise.all([
    readLogs(db, query, timeZone, { offset: (page - 1) * PAGE, limit: PAGE }),
    adminsForFilter(db),
    entry ? openEntry(db, entry, timeZone) : null,
  ]);
  return (
    <LogsView
      tab={tab}
      rows={read.rows}
      total={read.total}
      page={page}
      pageSize={PAGE}
      query={query}
      people={people}
      timeZoneLabel={timeZoneSummary(timeZone)}
      openKey={entry || null}
      opened={opened}
      trackerAddress={trackerAddress(
        process.env.NEXT_PUBLIC_POSTHOG_HOST,
        opened?.trackerSearch ?? null,
      )}
    />
  );
}

/** Where the error tracker lists errors matching these words, for a developer. */
function trackerAddress(host: string | undefined, words: string | null) {
  if (!words) return null;
  // The tracker's app lives beside the address errors are sent to.
  const app = (host || "https://us.i.posthog.com").replace(
    /^https:\/\/(\w+)\.i\./,
    "https://$1.",
  );
  return `${app}/error_tracking?${new URLSearchParams({ searchQuery: words })}`;
}
