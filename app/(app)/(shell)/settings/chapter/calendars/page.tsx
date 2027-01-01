import { Lock, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  listCalendars,
  openingOf,
  type CalendarSummary,
} from "@/server/calendars";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import {
  can,
  canEditCalendar,
  editsACalendar,
} from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { SuggestingEvents } from "./suggesting-events";
import { listRequirements } from "@/server/requirements";
import { listSubscribedCalendars } from "@/server/subscribed-calendars";
import { loadCalendarAudiences, whoCanSeeCalendar } from "@/server/calendars";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { timeAgo } from "@/lib/time-ago";
import { NoPermission } from "../../frame";
import { warnsNotOpen } from "./opening";
import { audienceWords } from "./who-can-see";

// Settings › Chapter › Calendars: every calendar the chapter has, the
// requirements' and the chapter's own, with who can see each. A calendar's
// editors without Manage calendars see only the calendars they can edit.

const LIST = "/settings/chapter/calendars";

const upcoming = (n: number) =>
  n === 0 ? "No upcoming events" : `${n} upcoming event${n === 1 ? "" : "s"}`;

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
      className="@container overflow-hidden rounded-md border border-border-default"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3 @max-[16rem]:flex-wrap">
        <h3 id={id} className={TYPE.sectionTitle}>
          {title}
        </h3>
        <span className="min-w-5.5 rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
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
  notOpenYet,
}: {
  calendar: CalendarSummary;
  line: string;
  locked: boolean;
  /** It's for everyone, and still isn't public in Google. */
  notOpenYet: boolean;
}) {
  return (
    <li className="border-border-muted not-first:border-t">
      <Link
        href={`${LIST}/${calendar.id}`}
        className="flex min-h-14 items-center gap-3 px-4 py-2 focus-inside hover:bg-control-hover lg:min-h-11"
      >
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: `var(--cal-${calendar.color})` }}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className={TYPE.itemTitle}>{calendar.name}</span>
            {notOpenYet && (
              // On its own background: the attention color is too faint on a
              // hovered row.
              <StatusLabel variant="attention" className="bg-canvas">
                Not open yet
              </StatusLabel>
            )}
          </span>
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
  if (!access) return <NoPermission />;
  const db = getDb();
  const manages = can(access, "manage-calendars");
  // Editing a calendar's events belongs to events, so its editors come in
  // only while that feature is on.
  const eventsOn = await isOn(db, "events", access);
  const editor = eventsOn && editsACalendar(access);
  if (!manages && !editor) return <NoPermission />;
  const all = (await listCalendars(db)).filter(
    (c) => manages || canEditCalendar(access, c.id),
  );
  const order = new Map(
    (await listRequirements(db)).map((r, i) => [r.id, i] as const),
  );
  const own = all.filter((c) => !c.requirementId);
  const notOpen = new Set<string>();
  for (const c of all) {
    if (await warnsNotOpen(db, openingOf(c))) notOpen.add(c.id);
  }
  // Null while subscribed calendars are switched off for this member, and
  // for a calendar's editor: nobody edits a subscribed calendar in HQ.
  const theirs =
    manages && (await isOn(db, "subscribed-calendars", access))
      ? await listSubscribedCalendars(db)
      : null;
  const audiences = theirs?.length ? await loadCalendarAudiences(db) : null;
  const subscribed = (theirs ?? []).map((c) => ({
    ...c,
    audience: whoCanSeeCalendar(audiences!, c.id),
  }));
  const whoCanSee = await audienceWords(db, [...own, ...subscribed]);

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
        here{theirs && ", and add calendars other chapters share with you"}.
      </p>
      <div className="flex flex-col gap-6">
        {manages && eventsOn && (
          <SuggestingEvents
            on={(await getChapterSettings(db)).suggestingEvents}
          />
        )}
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
                notOpenYet={notOpen.has(c.id)}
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
            add={manages && add("small")}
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
                  notOpenYet={notOpen.has(c.id)}
                />
              ))
            )}
          </Box>
          {manages && (
            <div className="mt-2 md:hidden">{add("bar", "w-full")}</div>
          )}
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
                      className="flex min-h-14 items-center gap-3 px-4 py-2 focus-inside hover:bg-control-hover lg:min-h-11"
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
