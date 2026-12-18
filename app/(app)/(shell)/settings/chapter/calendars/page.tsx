import { and, eq, inArray, isNull } from "drizzle-orm";
import { Lock, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { AudienceRow } from "@/server/audience";
import { listCalendars, type CalendarSummary } from "@/server/calendars";
import { getDb, type Database } from "@/server/db";
import { accountTypes, groups, positions } from "@/server/db/schema";
import { requireFeature } from "@/server/features/page";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listRequirements } from "@/server/requirements";
import { isOn } from "@/server/features/check";
import { listSubscribedCalendars } from "@/server/subscribed-calendars";
import { loadCalendarAudiences, whoCanSeeCalendar } from "@/server/calendars";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { timeAgo } from "@/lib/time-ago";
import { NoPermission } from "../../frame";

// Settings › Chapter › Calendars: every calendar the chapter has, the
// requirements' and the chapter's own, with who can see each.

const LIST = "/settings/chapter/calendars";

const upcoming = (n: number) =>
  n === 0 ? "No upcoming events" : `${n} upcoming event${n === 1 ? "" : "s"}`;

/** "Potential New Members, PNM Educator", "and 2 more" after three names. */
function names(list: string[]) {
  return list.length > 3
    ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more`
    : list.join(", ");
}

/** The names of everything the calendars' audience rows choose, by id. */
async function audienceNames(db: Database, rows: AudienceRow[]) {
  const ids = (k: keyof AudienceRow) => rows.flatMap((r) => r[k] ?? []);
  const named = new Map<string, string>();
  const typeIds = ids("accountTypeId");
  const groupIds = ids("groupId");
  const positionIds = ids("positionId");
  // One after another: inside a transaction they share one connection.
  if (typeIds.length) {
    for (const t of await db
      .select({
        id: accountTypes.id,
        name: accountTypes.name,
        plural: accountTypes.pluralName,
      })
      .from(accountTypes)
      .where(inArray(accountTypes.id, typeIds)))
      named.set(t.id, t.plural || t.name);
  }
  if (groupIds.length) {
    for (const g of await db
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(inArray(groups.id, groupIds)))
      named.set(g.id, g.name);
  }
  if (positionIds.length) {
    for (const p of await db
      .select({ id: positions.id, name: positions.name })
      .from(positions)
      .where(inArray(positions.id, positionIds)))
      named.set(p.id, p.name);
  }
  for (const [id, m] of await loadMemberNames(db, ids("memberId")))
    named.set(id, m.name);
  return named;
}

function Box({
  id,
  title,
  count,
  add,
  children,
}: {
  id: string;
  title: string;
  count: number;
  add?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h3 id={id} className={TYPE.sectionTitle}>
          {title}
        </h3>
        <span className="min-w-[22px] rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
          {count}
        </span>
        {add && <div className="ml-auto hidden md:block">{add}</div>}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

function Row({
  calendar,
  line,
  locked,
}: {
  calendar: CalendarSummary;
  line: string;
  locked: boolean;
}) {
  return (
    <li className="border-border-muted not-first:border-t">
      <Link
        href={`${LIST}/${calendar.id}`}
        className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-control-hover lg:min-h-11"
      >
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: `var(--cal-${calendar.color})` }}
        />
        <span className="min-w-0 flex-1">
          <span className={cn(TYPE.itemTitle, "block")}>{calendar.name}</span>
          <span
            className={cn("flex items-center gap-1 text-fg-muted", TYPE.small)}
          >
            {locked && <Lock aria-hidden className="size-4 shrink-0" />}
            {line}
          </span>
        </span>
      </Link>
    </li>
  );
}

export const instant = false;
export default async function CalendarsPage() {
  await requireFeature("month-calendar");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-calendars")) return <NoPermission />;
  const db = getDb();
  const all = await listCalendars(db);
  const order = new Map(
    (await listRequirements(db)).map((r, i) => [r.id, i] as const),
  );
  const own = all.filter((c) => !c.requirementId);
  // Null while subscribed calendars are switched off for this member.
  const theirs = (await isOn(db, "subscribed-calendars", access))
    ? await listSubscribedCalendars(db)
    : null;
  const audiences = theirs?.length ? await loadCalendarAudiences(db) : null;
  const subscribed = (theirs ?? []).map((c) => ({
    ...c,
    audience: whoCanSeeCalendar(audiences!, c.id),
  }));
  const rows = [...own, ...subscribed].flatMap((c) =>
    c.audience === "everyone" ? [] : c.audience,
  );
  const named = await audienceNames(db, rows);
  const [board] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.isExecutiveBoard, true), isNull(groups.deletedAt)));

  const whoCanSee = (c: Pick<CalendarSummary, "audience">) => {
    if (c.audience === "everyone") return "Everyone in the chapter";
    if (c.audience.length === 1 && c.audience[0]!.groupId === board?.id)
      return "Executive board";
    return names(
      c.audience.flatMap((r) => {
        const id = r.accountTypeId ?? r.groupId ?? r.positionId ?? r.memberId;
        const name = id && named.get(id);
        return name ? [name] : [];
      }),
    );
  };

  const required = all
    .filter((c) => c.requirementId)
    .sort(
      (a, b) =>
        (order.get(a.requirementId!) ?? Infinity) -
        (order.get(b.requirementId!) ?? Infinity),
    );
  const add = (size: "small" | "bar", className?: string) => (
    <Link
      href={`${LIST}/new`}
      className={buttonClass("default", size, className)}
    >
      <Plus aria-hidden />
      New calendar
    </Link>
  );

  const { timeZone } = await getChapterSettings(db);
  const addTheirs = (size: "small" | "bar", className?: string) => (
    <Link
      href={`${LIST}/subscribe`}
      className={buttonClass("default", size, className)}
    >
      <Plus aria-hidden />
      Add subscribed calendar
    </Link>
  );

  return (
    <div>
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        Requirement calendars come with each requirement. Make other calendars
        here, and add calendars other chapters share with you.
      </p>
      <div className="flex flex-col gap-6">
        <div>
          <Box
            id="requirement-calendars"
            title="Requirement calendars"
            count={required.length}
          >
            {required.map((c) => (
              <Row
                key={c.id}
                calendar={c}
                line={`Everyone in the chapter · ${upcoming(c.upcomingEvents)}`}
                locked={false}
              />
            ))}
          </Box>
          <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
            Their name and color come from the requirement.
          </p>
        </div>
        <div>
          <Box
            id="chapter-calendars"
            title="Chapter calendars"
            count={own.length}
            add={add("small")}
          >
            {own.length === 0 ? (
              <li className="px-4 py-3 text-fg-muted">
                No other calendars yet. Make one for meetings, the exec board or
                a committee.
              </li>
            ) : (
              own.map((c) => (
                <Row
                  key={c.id}
                  calendar={c}
                  line={`${whoCanSee(c)} · ${upcoming(c.upcomingEvents)}`}
                  locked={c.audience !== "everyone"}
                />
              ))
            )}
          </Box>
          <div className="mt-2 md:hidden">{add("bar", "w-full")}</div>
        </div>
        {theirs && (
          <div>
            <Box
              id="subscribed-calendars"
              title="Subscribed calendars"
              count={subscribed.length}
              add={addTheirs("small")}
            >
              {subscribed.length === 0 ? (
                <li className="px-4 py-3 text-fg-muted">
                  No subscribed calendars. Add one another chapter shares with
                  you.
                </li>
              ) : (
                subscribed.map((c) => (
                  <li
                    key={c.id}
                    className="border-border-muted not-first:border-t"
                  >
                    <Link
                      href={`${LIST}/subscribed/${c.id}`}
                      className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-control-hover lg:min-h-11"
                    >
                      <span
                        aria-hidden
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: `var(--cal-${c.color})` }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className={TYPE.itemTitle}>{c.name}</span>
                          {c.readFailedAt && (
                            // On its own background: the attention color is too faint
                            // on a hovered row.
                            <StatusLabel
                              variant="attention"
                              className="bg-canvas"
                            >
                              Can&apos;t read
                            </StatusLabel>
                          )}
                        </span>
                        <span className={cn("block text-fg-muted", TYPE.small)}>
                          {c.googleName ?? c.name} in Google · {whoCanSee(c)}
                          {c.readAt ? (
                            c.readFailedAt ? (
                              ` · Last read ${formatChapterTime(c.readAt, timeZone, "EEE, MMM d")}`
                            ) : (
                              ` · Updated ${timeAgo(c.readAt, now())}`
                            )
                          ) : c.readFailedAt ? (
                            <span className="text-attention-subtle-fg">
                              {" · Never read"}
                            </span>
                          ) : (
                            " · Not read yet"
                          )}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))
              )}
            </Box>
            <div className="mt-2 md:hidden">{addTheirs("bar", "w-full")}</div>
          </div>
        )}
      </div>
    </div>
  );
}
