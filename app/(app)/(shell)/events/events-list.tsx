"use client";

import { ChevronLeft, ChevronRight, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog, Popover } from "radix-ui";
import { useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import type { GoogleCalendar } from "@/server/google/member-calendar";
import { cn, saved } from "@/lib/utils";
import { showGoogleCalendar } from "./actions";

// The Events page's List view (DESIGN.md › Events and the calendar, "Before
// the month calendar is built"; Components › Calendar list and Calendar
// entry). Until chapter events exist, its rows are the member's own Google
// events, muted, as the design draws them beside the chapter's.

export type Day = {
  /** "2027-03-18" */
  date: string;
  rows: { key: string; time: string; title: string; calendarName: string }[];
};

/** Null while `calendar-reading` is off for the member. */
export type GoogleState =
  | null
  | { status: "ok"; calendars: GoogleCalendar[] }
  | { status: "not-connected" | "failed" | "access-ended" };

const SMALL =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";
const ITEM_TITLE =
  "text-[15px] leading-5 font-semibold md:leading-[22px] lg:text-sm lg:leading-5";
const SETTINGS = "/settings/google-calendar";

export function EventsList({
  period,
  monthName,
  previous,
  next,
  isCurrentMonth,
  today,
  days,
  google,
}: {
  period: string;
  monthName: string;
  previous: string;
  next: string;
  isCurrentMonth: boolean;
  today: string;
  days: Day[];
  google: GoogleState;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [showEarlier, setShowEarlier] = useState(false);
  const calendars = google?.status === "ok" ? google.calendars : [];
  const [shownCalendars, setShown] = useOptimistic(
    calendars,
    (list, change: { id: string; shown: boolean }) =>
      list.map((c) => (c.id === change.id ? { ...c, shown: change.shown } : c)),
  );
  const [, startSaving] = useTransition();

  const change = (id: string, shown: boolean) =>
    startSaving(async () => {
      setShown({ id, shown });
      if (!(await saved(showGoogleCalendar({ calendarId: id, shown }))))
        toast.error("Couldn't save. Try again.");
      router.refresh();
    });
  const showAll = () =>
    startSaving(async () => {
      const hidden = shownCalendars.filter((c) => !c.shown);
      for (const c of hidden) setShown({ id: c.id, shown: true });
      const results = await Promise.all(
        hidden.map((c) =>
          saved(showGoogleCalendar({ calendarId: c.id, shown: true })),
        ),
      );
      if (results.includes(false)) toast.error("Couldn't save. Try again.");
      router.refresh();
    });

  const hiddenCount = shownCalendars.filter((c) => !c.shown).length;
  const earlier = isCurrentMonth ? days.filter((d) => d.date < today) : [];
  const visible = showEarlier ? days : days.filter((d) => !earlier.includes(d));

  const filter = (
    <FilterPanel
      google={google}
      calendars={shownCalendars}
      hiddenCount={hiddenCount}
      onChange={change}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {/* The toolbar (DESIGN.md › Header, tablet and desktop; on phones the
          same controls in one row). No view switch until the month calendar. */}
      <div className="flex min-h-10 items-center gap-2 lg:min-h-8">
        <Link
          href="/events"
          className={buttonClass("default", "control", "max-md:order-4")}
        >
          Today
        </Link>
        <Link
          href={previous}
          aria-label="Previous"
          className={buttonClass("invisible", "icon", "max-md:order-1")}
        >
          <ChevronLeft aria-hidden />
        </Link>
        <Link
          href={next}
          aria-label="Next"
          className={buttonClass("invisible", "icon", "max-md:order-3")}
        >
          <ChevronRight aria-hidden />
        </Link>
        <h2 className="truncate text-base leading-6 font-semibold max-md:order-2 max-md:flex-1">
          {period}
        </h2>
        <span className="flex-1 max-md:hidden" />
        <div className="max-md:order-5">{filter}</div>
      </div>

      {google?.status === "failed" && (
        <Flash
          variant="attention"
          action={
            <Button
              size="small"
              busy={refreshing}
              onClick={() => startRefresh(() => router.refresh())}
            >
              {refreshing ? "Trying again…" : "Try again"}
            </Button>
          }
        >
          Couldn&apos;t load your Google Calendar. Chapter events are still
          here.
        </Flash>
      )}
      {google?.status === "access-ended" && (
        <Flash
          variant="attention"
          action={
            <Link href={SETTINGS} className="text-link underline">
              Reconnect
            </Link>
          }
        >
          Google Calendar stopped working. Reconnect it to see your own events.
        </Flash>
      )}

      {hiddenCount > 0 && (
        <p className={cn(SMALL, "text-fg-muted")}>
          Showing {calendars.length - hiddenCount} of {calendars.length}{" "}
          calendars.{" "}
          <button type="button" onClick={showAll} className="text-link">
            Show all
          </button>
        </p>
      )}

      {earlier.length > 0 && !showEarlier && (
        <Button
          variant="invisible"
          className="self-start"
          onClick={() => setShowEarlier(true)}
        >
          Show earlier days
        </Button>
      )}

      {visible.length === 0 ? (
        <section className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <h3 className="text-base leading-6 font-semibold">
            {hiddenCount > 0
              ? "No events in the calendars you're showing."
              : `No events in ${monthName}.`}
          </h3>
          {hiddenCount > 0 && (
            <Button className="mt-2" onClick={showAll}>
              Show all calendars
            </Button>
          )}
        </section>
      ) : (
        visible.map((day) => (
          <DayBox key={day.date} day={day} isToday={day.date === today} />
        ))
      )}
    </div>
  );
}

function DayBox({ day, isToday }: { day: Day; isToday: boolean }) {
  const label = new Date(`${day.date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (
    <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
      <h3 className="flex items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold">
        {isToday ? `Today · ${label}` : label}
        <span className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-full bg-counter-bg px-[7px] text-xs leading-[18px] font-medium tabular-nums">
          {day.rows.length}
        </span>
      </h3>
      <ul>
        {day.rows.map((row) => (
          // The member's own Google event: muted, a ring for the dot, no link.
          <li
            key={row.key}
            className="flex gap-2 border-b border-border-muted px-4 py-3 last:border-b-0"
          >
            <span
              className={cn(
                SMALL,
                "w-[72px] shrink-0 whitespace-nowrap text-fg-muted tabular-nums max-md:hidden",
              )}
            >
              {row.time}
            </span>
            <span
              aria-hidden
              className="mt-1.5 size-2 shrink-0 rounded-full border border-fg-muted"
            />
            <span className="min-w-0">
              <span className={cn(ITEM_TITLE, "block text-fg-muted")}>
                {row.title}
              </span>
              <span className={cn(SMALL, "block text-fg-muted")}>
                <span className="md:hidden">{row.time} · </span>
                Your Google Calendar · {row.calendarName}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Filter (DESIGN.md › Events and the calendar › Filter): a popover on tablet
 * and desktop and the "View and filter" sheet on phones. In milestone 1 it
 * holds only "Your Google calendars"; Show and the chapter's calendars come
 * with chapter events.
 */
function FilterPanel({
  google,
  calendars,
  hiddenCount,
  onChange,
}: {
  google: GoogleState;
  calendars: GoogleCalendar[];
  hiddenCount: number;
  onChange: (id: string, shown: boolean) => void;
}) {
  const body = !google ? (
    // Placeholder copy: with calendar-reading off there's nothing to filter
    // until chapter events and their Show group come.
    <p className={cn(SMALL, "px-2 py-1 text-fg-muted")}>
      Nothing to filter yet.
    </p>
  ) : (
    <div className="flex flex-col">
      <h3 className="px-2 pt-1 pb-1 text-xs leading-[18px] font-semibold text-fg-muted">
        Your Google calendars
      </h3>
      {google.status === "ok" ? (
        <>
          {calendars.map((c) => (
            <label
              key={c.id}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-control-hover lg:min-h-8"
            >
              <input
                type="checkbox"
                checked={c.shown}
                onChange={(e) => onChange(c.id, e.target.checked)}
                className="size-4 accent-accent-emphasis"
              />
              {c.name}
            </label>
          ))}
          <p className={cn(SMALL, "px-2 pt-2 text-fg-muted")}>
            Hidden calendars don&apos;t count toward your free time.
          </p>
          <Link href={SETTINGS} className={cn(SMALL, "px-2 pt-2 text-link")}>
            Google Calendar settings
          </Link>
        </>
      ) : google.status === "not-connected" ? (
        <div className="flex flex-col items-start gap-2 px-2 pt-1">
          <p className={cn(SMALL, "text-fg-muted")}>
            See your own events next to the chapter&apos;s.
          </p>
          <Link href={SETTINGS} className={buttonClass("default")}>
            Connect Google Calendar
          </Link>
        </div>
      ) : (
        <Link href={SETTINGS} className={cn(SMALL, "px-2 pt-1 text-link")}>
          Google Calendar settings
        </Link>
      )}
    </div>
  );
  const name = hiddenCount
    ? `View and filter, ${hiddenCount} on`
    : "View and filter";
  return (
    <>
      <Popover.Root>
        <Popover.Trigger
          className={buttonClass("default", "control", "max-md:hidden")}
        >
          <SlidersHorizontal aria-hidden />
          Filter
          {hiddenCount > 0 && (
            <span className="tabular-nums">{hiddenCount}</span>
          )}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={4}
            className="z-50 w-[360px] rounded-lg border border-border-default bg-canvas p-2 shadow-overlay dark:bg-canvas-subtle"
          >
            {body}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {/* DESIGN.md › Dialog and sheet › Phone sheet. */}
      <Dialog.Root>
        <Dialog.Trigger
          aria-label={name}
          className={buttonClass("invisible", "icon", "relative md:hidden")}
        >
          <SlidersHorizontal aria-hidden />
          {hiddenCount > 0 && (
            <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-emphasis px-1 text-xs leading-4 font-semibold text-white ring-2 ring-canvas">
              {hiddenCount}
            </span>
          )}
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[90vh] flex-col overflow-y-auto rounded-t-lg border-t border-border-default bg-canvas pt-2 pb-4 shadow-overlay"
          >
            <span
              aria-hidden
              className="mx-auto h-1 w-8 shrink-0 rounded-full bg-border-default"
            />
            <div className="flex items-center justify-between p-4 pt-2">
              <Dialog.Title className="text-base leading-6 font-semibold">
                View and filter
              </Dialog.Title>
              <Dialog.Close
                aria-label="Close"
                className={buttonClass("invisible", "icon")}
              >
                <X aria-hidden />
              </Dialog.Close>
            </div>
            <div className="px-2">{body}</div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
