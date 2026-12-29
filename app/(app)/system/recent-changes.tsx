import { desc, eq } from "drizzle-orm";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { TYPE } from "@/components/ui/type";
import { bySystemAdmin } from "@/lib/system-admin-name";
import { cn } from "@/lib/utils";
import { withoutActor } from "@/server/audit-kinds";
import { formatChapterTime } from "@/server/chapter-time";
import type { Database } from "@/server/db";
import { auditLog, members } from "@/server/db/schema";
import { memberNameSql } from "@/server/members/name";
import { Box } from "./system-box";

// Recent changes: when something breaks, what changed last is the first thing
// to rule out. The latest five, three on phones and tablets.

const SHOWN = 5;
const ON_SMALL_SCREENS = 3;
// Where every change is listed, the Changes tab of the system admin's logs.
const ALL_CHANGES = "/system/logs?tab=changes";

const NOT_A_MEMBER = {
  developer: "A developer",
  hq: "The app",
} as const;

/** The page a change is about, where the system admin has one. */
function hrefFor(recordType: string, recordId: string) {
  if (recordType === "feature-switch")
    return `/system/feature-switches/${encodeURIComponent(recordId)}`;
  if (recordType === "system-admin") return "/system/system-admins";
  return ALL_CHANGES;
}

export async function RecentChanges({
  db,
  timeZone,
}: {
  db: Database;
  timeZone: Promise<string>;
}) {
  const [entries, zone] = await Promise.all([
    db
      .select({
        id: auditLog.id,
        at: auditLog.at,
        actorKind: auditLog.actorKind,
        actorName: auditLog.actorName,
        actorMemberId: auditLog.actorMemberId,
        memberName: memberNameSql,
        summary: auditLog.summary,
        recordType: auditLog.recordType,
        recordId: auditLog.recordId,
      })
      .from(auditLog)
      .leftJoin(members, eq(members.id, auditLog.actorMemberId))
      .orderBy(desc(auditLog.at), desc(auditLog.id))
      .limit(SHOWN),
    timeZone,
  ]);
  const who = (e: (typeof entries)[number]) =>
    e.actorKind === "developer" || e.actorKind === "hq"
      ? (e.actorName ?? NOT_A_MEMBER[e.actorKind])
      : e.actorKind === "member" || (!e.actorKind && e.actorMemberId)
        ? (e.memberName ?? e.actorName ?? "A member")
        : bySystemAdmin(e.actorName);
  return (
    <Box id="recent-changes" title="Recent changes">
      {entries.length === 0 ? (
        <p className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>
          Nothing has been recorded yet.
        </p>
      ) : (
        <>
          <ul>
            {entries.map((e, i) => (
              <li
                key={e.id}
                className={cn(
                  "border-t border-border-muted first:border-t-0",
                  i >= ON_SMALL_SCREENS && "max-lg:hidden",
                )}
              >
                <Link
                  href={hrefFor(e.recordType, e.recordId)}
                  className="flex items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block wrap-anywhere">
                      {withoutActor(e.summary)}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {`${who(e)} · ${formatChapterTime(e.at, zone, "MMM d, h:mm a")}`}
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
            href={ALL_CHANGES}
            className={cn(
              "block border-t border-border-muted px-4 py-3 text-link underline",
              TYPE.small,
            )}
          >
            See all changes
          </Link>
        </>
      )}
    </Box>
  );
}
