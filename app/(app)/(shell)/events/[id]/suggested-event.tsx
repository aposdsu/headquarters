import { CalendarDays, CalendarX, Pencil, Users } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { richTextPreviewLinks } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import { getCalendar } from "@/server/calendars";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import {
  descriptionForReading,
  requirementsById,
  seriesSummary,
  type EventDetail,
} from "@/server/events";
import { keptPreviews } from "@/server/links/previews";
import { loadMemberNames } from "@/server/members/name";
import { canEditCalendar, type Access } from "@/server/permissions/check";
import {
  eventsAtSameTime,
  suggesterToTell,
  waitsForOthers,
} from "@/server/suggestions";
import { Page } from "../../../_shell/page-frame";
import { MoreActions } from "../event-lifecycle";
import { NeedsJavaScript } from "../needs-javascript";
import {
  AboutEvent,
  CalendarFact,
  CreditLine,
  EventPeople,
  eventTimes,
  Fact,
  LocationFacts,
  RepeatFact,
  repeatsWords,
} from "./event-parts";
import { SuggestionActions } from "./suggestion-actions";

// A suggested event's page, until an officer approves it: the event's facts
// and where the suggestion stands, with nothing that needs it to be on the
// calendar (its sign-up list, files, sharing or guests). Whoever can edit its
// calendar approves or declines it; whoever suggested it edits or deletes it.

export async function SuggestedEvent({
  event,
  access,
}: {
  event: EventDetail;
  access: Access;
}) {
  const db = getDb();
  const suggestion = event.suggestion!;
  const waiting = suggestion.state === "waiting";
  const mine = suggestion.byId === access.memberId;
  const approves = canEditCalendar(access, event.calendarId);
  const deciding = waiting && approves;
  const [
    { timeZone },
    names,
    requirements,
    description,
    previews,
    series,
    calendar,
    sameTime,
    toTell,
    othersWait,
  ] = await Promise.all([
    getChapterSettings(db),
    loadMemberNames(db, [
      ...event.chairIds,
      ...[event.organiserId, suggestion.byId, suggestion.decidedById].filter(
        (id) => id !== null,
      ),
    ]),
    requirementsById(
      db,
      [...event.attendCredit, ...event.driverCredit].map(
        (c) => c.requirementId,
      ),
    ),
    descriptionForReading(db, event),
    // Reading the page never reads a link: only previews HQ already has show.
    keptPreviews(db, richTextPreviewLinks(event.descriptionHtml)),
    event.seriesId ? seriesSummary(db, event.seriesId) : null,
    event.calendarId ? getCalendar(db, event.calendarId) : null,
    deciding ? eventsAtSameTime(db, access, event) : [],
    deciding ? suggesterToTell(db, suggestion.byId, access.memberId) : null,
    deciding && waitsForOthers(db, access, event),
  ]);
  const day = (d: Date) => formatChapterTime(d, timeZone, "EEE, MMM d");
  const nameOf = (id: string | null) => (id ? names.get(id) : undefined);
  const suggester = nameOf(suggestion.byId);
  const suggestedBy = suggester?.name ?? "A former member";
  const decidedBy = nameOf(suggestion.decidedById)?.name ?? "A former member";
  const passed = event.ends <= now();
  const suggestedOn = day(event.createdAt);
  const decidedOn = suggestion.decidedAt && day(suggestion.decidedAt);
  const repeats = repeatsWords(event, series, timeZone);

  return (
    <Page
      title={event.title}
      width="list"
      {...(deciding && {
        backLabel: "Closing queue",
        backHref: "/closing-queue",
      })}
    >
      <NeedsJavaScript />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr] lg:gap-x-8">
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1">
          <EventPeople
            organiser={nameOf(event.organiserId) ?? null}
            chairs={event.chairIds.flatMap((id) => names.get(id) ?? [])}
          />
          <div className="flex flex-col gap-2">
            <CreditLine
              title="Credit"
              rows={event.attendCredit}
              requirements={requirements}
            />
            <CreditLine
              title="Credit for drivers"
              rows={event.driverCredit}
              requirements={requirements}
            />
          </div>
        </div>

        <aside
          aria-label="Event details"
          className="flex flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          {!waiting ? (
            <Flash variant="attention">
              <span className="block">
                <strong className="font-semibold">{decidedBy}</strong> declined
                this event on {decidedOn}.
              </span>
              {suggestion.reason && (
                <span className="block break-words">
                  &ldquo;{suggestion.reason}&rdquo;
                </span>
              )}
              {mine && (
                <span className="block">
                  Edit it and submit it again, or delete it.
                </span>
              )}
            </Flash>
          ) : approves ? (
            <Flash variant="attention">
              <span className="block">
                <strong className="font-semibold">{suggestedBy}</strong>{" "}
                suggested this event on {suggestedOn}.
              </span>
              <span className="block">
                It isn&apos;t on the calendar, and only officers who approve
                events can see it{!passed && ", until you approve it"}.
              </span>
            </Flash>
          ) : passed ? (
            <Flash variant="attention">
              <span className="block">
                This event&apos;s date has passed, so it can&apos;t be approved.
              </span>
              <span className="block">Change the date, or delete it.</span>
            </Flash>
          ) : (
            <Flash variant="info">
              <span className="block">
                It isn&apos;t on the calendar yet, and nobody can sign up.
              </span>
              <span className="block">
                You&apos;ll get a notification when an officer approves or
                declines it.
              </span>
            </Flash>
          )}
          <SuggestionActions
            id={event.id}
            title={event.title}
            state={suggestion.state}
            under={
              !waiting
                ? `By ${decidedBy} · ${decidedOn}`
                : approves
                  ? `Suggested by ${suggestedBy} · ${suggestedOn}`
                  : `Submitted ${suggestedOn}`
            }
            decide={
              deciding
                ? {
                    passed,
                    tells: nameOf(toTell) ?? null,
                    dates: !event.seriesId
                      ? "one"
                      : othersWait
                        ? "editable"
                        : "all",
                  }
                : null
            }
          />
          {(deciding || mine) && (
            <div className="flex flex-col gap-2 lg:order-3">
              {deciding && (
                <Link
                  href={`/events/${event.id}/edit`}
                  className={buttonClass("default", "control", "w-full")}
                >
                  <Pencil aria-hidden />
                  Edit event
                </Link>
              )}
              {mine && (
                <MoreActions
                  event={{
                    id: event.id,
                    day: day(event.starts),
                    inSeries: event.seriesId !== null,
                    cancelled: false,
                    cancellable: false,
                    suggested: true,
                  }}
                />
              )}
            </div>
          )}
          <ul className="flex flex-col gap-3 rounded-md border border-border-default p-4 lg:order-2">
            <Fact icon={<CalendarDays aria-hidden className="size-4" />}>
              {eventTimes(event, timeZone)}
            </Fact>
            {repeats && <RepeatFact repeats={repeats} />}
            {sameTime.map((other) => (
              <Fact
                key={other.id}
                icon={<CalendarX aria-hidden className="size-4" />}
              >
                <span className="block">Same time as {other.title}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {eventTimes(other, timeZone, { short: true })}
                  {other.calendarName && ` · ${other.calendarName} calendar`}
                </span>
              </Fact>
            ))}
            <LocationFacts locations={event.locations} />
            <Fact icon={<Users aria-hidden className="size-4" />}>
              <span className="block">
                {event.attendanceLimit === null
                  ? "No limit"
                  : `Up to ${event.attendanceLimit} ${event.attendanceLimit === 1 ? "person" : "people"}`}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                Sign-ups open once it&apos;s approved
              </span>
            </Fact>
            {calendar && <CalendarFact calendar={calendar} />}
          </ul>
        </aside>

        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-2">
          <AboutEvent description={description} previews={previews} />
        </div>
      </div>
      {/* The sticky bar's room at the end of the page. */}
      <div aria-hidden className="h-[69px] lg:hidden" />
    </Page>
  );
}
