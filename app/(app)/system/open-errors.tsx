import { desc, eq } from "drizzle-orm";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { shortTime } from "@/server/audit-rows";
import { now } from "@/server/clock";
import type { Database } from "@/server/db";
import { errorLog } from "@/server/db/schema";
import { Box } from "./system-box";

// Open errors: the three newest that nobody has marked as fixed, from the
// copy of each error HQ keeps. Nothing at all while there are none.

const SHOWN = 3;

export async function OpenErrors({
  db,
  timeZone,
}: {
  db: Database;
  timeZone: Promise<string>;
}) {
  const open = eq(errorLog.status, "open");
  const [total, newest, zone] = await Promise.all([
    db.$count(errorLog, open),
    db
      .select({
        id: errorLog.id,
        message: errorLog.message,
        location: errorLog.location,
        times: errorLog.times,
        lastSeenAt: errorLog.lastSeenAt,
      })
      .from(errorLog)
      .where(open)
      .orderBy(desc(errorLog.lastSeenAt), desc(errorLog.id))
      .limit(SHOWN),
    timeZone,
  ]);
  if (total === 0) return null;
  const today = now();
  return (
    <Box
      id="open-errors"
      title="Open errors"
      aside={<Counter>{total}</Counter>}
    >
      <ul>
        {newest.map((e) => (
          <li
            key={e.id}
            className="border-t border-border-muted first:border-t-0"
          >
            <Link
              href={`/system/logs?${new URLSearchParams({ tab: "errors", entry: `error:${e.id}` })}`}
              className="flex items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
            >
              <span className="min-w-0 flex-1">
                <span className="block wrap-anywhere">{e.message}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {`${e.times.toLocaleString("en-US")} ${e.times === 1 ? "time" : "times"} · ${shortTime(e.lastSeenAt, zone, today)}`}
                </span>
              </span>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-fg-muted"
              />
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href="/system/logs?tab=errors"
        className={cn(
          "block border-t border-border-muted px-4 py-3 text-link underline",
          TYPE.small,
        )}
      >
        See all errors
      </Link>
    </Box>
  );
}
