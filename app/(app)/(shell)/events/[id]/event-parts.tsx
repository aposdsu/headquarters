import { ExternalLink, Pencil, Repeat } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { locationIcon } from "@/components/location-icon";
import { RequirementLabel } from "@/components/requirement-label";
import { RICH_TEXT } from "@/components/rich-text-style";
import { buttonClass, INVISIBLE_ON_DESKTOP } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { formatDuration } from "@/lib/duration";
import { plural } from "@/lib/counted-words";
import { linkHref } from "@/lib/locations";
import { repeatWords } from "@/lib/repeat";
import { splitAtPreviews } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import type {
  CreditRow,
  EventDetail,
  requirementsById,
  seriesSummary,
} from "@/server/events";
import type { keptPreviews } from "@/server/links/previews";
import type { MemberName } from "@/server/members/name";

// The parts an event's page shows whether it's on the calendar or only
// suggested: who runs it, what it gives, when, where and what it's about.

const DAY = 24 * 60 * 60 * 1000;

/** The page's buttons: a row that wraps under the title; on desktop, stacked in the right column. */
export const EVENT_ACTIONS =
  "flex flex-wrap gap-2 page-lg:order-3 page-lg:flex-col page-lg:flex-nowrap";

/** "Edit event", which phones shorten to "Edit" on the screen only. */
export function EditEventLink({ id }: { id: string }) {
  return (
    <Link
      href={`/events/${id}/edit`}
      className={buttonClass("default", "control", INVISIBLE_ON_DESKTOP)}
    >
      <Pencil aria-hidden />
      <span>
        Edit<span className="max-page-md:sr-only"> event</span>
      </span>
    </Link>
  );
}

/**
 * When the event is: "Fri, Mar 26, 7:00 PM – 9:00 PM", or, `short`,
 * "Fri, Mar 26, 7:00–9:00 PM".
 */
export function eventTimes(
  event: Pick<EventDetail, "starts" | "ends" | "allDay">,
  timeZone: string,
  { short = false } = {},
): string {
  const time = (d: Date, pattern: string) =>
    formatChapterTime(d, timeZone, pattern);
  const lastDay = new Date(event.ends.getTime() - (event.allDay ? DAY : 0));
  const sameDay =
    time(event.starts, "yyyy-MM-dd") === time(lastDay, "yyyy-MM-dd");
  if (short && sameDay && !event.allDay) {
    const shared = time(event.starts, "a") === time(event.ends, "a");
    return `${time(event.starts, shared ? "EEE, MMM d, h:mm" : "EEE, MMM d, h:mm a")}–${time(event.ends, "h:mm a")}`;
  }
  return event.allDay
    ? sameDay
      ? time(event.starts, "EEE, MMM d")
      : `${time(event.starts, "EEE, MMM d")} – ${time(lastDay, "EEE, MMM d")}`
    : sameDay
      ? `${time(event.starts, "EEE, MMM d, h:mm a")} – ${time(event.ends, "h:mm a")}`
      : `${time(event.starts, "EEE, MMM d, h:mm a")} – ${time(event.ends, "EEE, MMM d, h:mm a")}`;
}

/** How it repeats, "Repeats every Tuesday", and where the series ends. */
export function repeatsWords(
  event: Pick<EventDetail, "repeat" | "starts">,
  series: Awaited<ReturnType<typeof seriesSummary>> | null,
  timeZone: string,
): { words: string; until: string } | null {
  if (event.repeat === "none" || !series) return null;
  return {
    words: `Repeats ${repeatWords(event.repeat, formatChapterTime(event.starts, timeZone, "yyyy-MM-dd")).replace(/^Every/, "every")}`,
    until: `Until ${formatChapterTime(series.lastStarts, timeZone, "EEE, MMM d")} · ${plural(series.events, "event")}`,
  };
}

export function RepeatFact({
  repeats,
}: {
  repeats: { words: string; until: string };
}) {
  return (
    <Fact icon={<Repeat aria-hidden className="size-4" />}>
      <span className="block">{repeats.words}</span>
      <span className={cn("block text-fg-muted", TYPE.small)}>
        {repeats.until}
      </span>
    </Fact>
  );
}

/** The organiser and the chairs, by name. */
export function EventPeople({
  organiser,
  chairs,
}: {
  organiser: { name: string } | null;
  chairs: MemberName[];
}) {
  if (!organiser && chairs.length === 0) return null;
  return (
    <div className={cn("text-fg-muted", TYPE.small)}>
      {organiser && (
        <p>
          Organiser{" "}
          <span className="font-semibold text-fg-default">
            {organiser.name}
          </span>
        </p>
      )}
      {chairs.length > 0 && (
        <p>
          {chairs.length === 1 ? "Event chair" : "Event chairs"}{" "}
          {chairs.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ", "}
              <span className="font-semibold text-fg-default">{c.name}</span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** What the event gives: each requirement with its amount. */
export function CreditLine({
  title,
  rows,
  requirements,
}: {
  title: string;
  rows: CreditRow[];
  requirements: Awaited<ReturnType<typeof requirementsById>>;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-fg-muted">{title}</span>
      {rows.map((c) => {
        const r = requirements.get(c.requirementId);
        if (!r) return null;
        const amount =
          r.kind === "hours" ? formatDuration(c.amount) : String(c.amount);
        return (
          <RequirementLabel key={c.requirementId} color={r.color}>
            {r.name} {amount}
          </RequirementLabel>
        );
      })}
    </div>
  );
}

/** The description, with each previewed link's card under its paragraph. */
export function AboutEvent({
  description,
  previews,
}: {
  description: string;
  previews: Awaited<ReturnType<typeof keptPreviews>>;
}) {
  if (!description) return null;
  return (
    <section>
      <h2 className={TYPE.sectionTitle}>About</h2>
      {/* Each previewed link's card goes under its paragraph. */}
      {splitAtPreviews(description, (url) => previews.has(url)).map(
        (part, i) =>
          part.kind === "card" ? (
            <div key={i} className="mt-2">
              <LinkPreviewCard preview={previews.get(part.url)!} />
            </div>
          ) : (
            <div
              key={i}
              className={cn("mt-2", RICH_TEXT)}
              // Sanitised before it was saved (lib/rich-text.ts).
              dangerouslySetInnerHTML={{ __html: part.html }}
            />
          ),
      )}
    </section>
  );
}

/** Where the event is: a link for a call, or a place opened in Google Maps. */
export function LocationFacts({
  locations,
}: {
  locations: EventDetail["locations"];
}) {
  return (
    <>
      {locations.map((l, i) => {
        const Icon = locationIcon(l.label);
        const note = l.note && (
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {l.note}
          </span>
        );
        if (l.label) {
          return (
            <Fact key={i} icon={<Icon aria-hidden className="size-4" />}>
              <span className="block">{l.label}</span>
              <a
                href={linkHref(l.text)}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  "block break-all text-link underline",
                  TYPE.small,
                )}
              >
                {l.text}
              </a>
              {note}
            </Fact>
          );
        }
        return (
          <li key={i}>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.text)}`}
              target="_blank"
              rel="noreferrer"
              className="-m-1 flex items-start gap-3 rounded-md p-1 hover:bg-control-hover"
            >
              <Icon
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-fg-muted"
              />
              <span className="min-w-0 flex-1">
                <span className="block">{l.text}</span>
                {note}
              </span>
              <ExternalLink
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-fg-muted"
              />
            </a>
          </li>
        );
      })}
    </>
  );
}

/** The calendar it's on, and the member's own Google calendar if it's there. */
export function CalendarFact({
  calendar,
  inGoogle = null,
}: {
  calendar: { name: string; color: string };
  inGoogle?: string | null;
}) {
  return (
    <Fact
      icon={
        <span className="flex size-4 items-center justify-center">
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ backgroundColor: `var(--cal-${calendar.color})` }}
          />
        </span>
      }
    >
      <span className="block">{calendar.name}</span>
      {inGoogle && (
        <span className={cn("block text-fg-muted", TYPE.small)}>
          In your Google Calendar ({inGoogle})
        </span>
      )}
    </Fact>
  );
}

export function Fact({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-fg-muted">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  );
}
