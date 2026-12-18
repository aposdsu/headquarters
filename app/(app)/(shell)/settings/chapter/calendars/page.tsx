import { Lock, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { listCalendars, type CalendarSummary } from "@/server/calendars";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import {
  can,
  canEditCalendar,
  editsACalendar,
} from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listRequirements } from "@/server/requirements";
import { NoPermission } from "../../frame";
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
  if (!access) return <NoPermission />;
  const db = getDb();
  const manages = can(access, "manage-calendars");
  // Editing a calendar's events belongs to events, so its editors come in
  // only while that feature is on.
  const editor = (await isOn(db, "events", access)) && editsACalendar(access);
  if (!manages && !editor) return <NoPermission />;
  const all = (await listCalendars(db)).filter(
    (c) => manages || canEditCalendar(access, c.id),
  );
  const order = new Map(
    (await listRequirements(db)).map((r, i) => [r.id, i] as const),
  );
  const own = all.filter((c) => !c.requirementId);
  const whoCanSee = await audienceWords(db, own);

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
                />
              ))
            )}
          </Box>
          {manages && (
            <div className="mt-2 md:hidden">{add("bar", "w-full")}</div>
          )}
        </div>
      </div>
    </div>
  );
}
