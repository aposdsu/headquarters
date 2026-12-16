import { CalendarDays, ExternalLink, Pencil, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { locationIcon } from "@/components/location-icon";
import { RequirementLabel } from "@/components/requirement-label";
import { RICH_TEXT } from "@/components/rich-text-editor";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { formatDuration } from "@/lib/duration";
import { linkHref } from "@/lib/locations";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import {
  canEditEvent,
  descriptionForReading,
  getEvent,
  hasRoomToVolunteer,
  requirementsById,
  type CreditRow,
  type EventDetail,
} from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { loadMemberNames } from "@/server/members/name";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { NeedsJavaScript } from "../needs-javascript";
import { VolunteerButton } from "./volunteer-button";

// An event's page: who runs it, what it gives, when and where, and what
// it's about. Organisers, chairs and anyone who can create events get Edit
// event; a member gets Volunteer to chair while there's room. Signing up,
// the list, files and photos come later.
export const instant = false;

const DAY = 24 * 60 * 60 * 1000;

export default async function EventPage({ params }: PageProps<"/events/[id]">) {
  await requireFeature("events");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !access) notFound();
  const db = getDb();
  const event = await getEvent(db, id);
  if (!event) notFound();
  const credits = [
    ...event.attendCredit,
    ...event.runCredit,
    ...event.driverCredit,
  ];
  const [{ timeZone }, names, requirements, description] = await Promise.all([
    getChapterSettings(db),
    loadMemberNames(db, [
      ...(event.organiserId ? [event.organiserId] : []),
      ...event.chairIds,
    ]),
    requirementsById(
      db,
      credits.map((c) => c.requirementId),
    ),
    descriptionForReading(db, event),
  ]);
  const organiser = event.organiserId ? names.get(event.organiserId) : null;
  const chairs = event.chairIds.flatMap((c) => names.get(c) ?? []);
  const editable = canEditEvent(access, event);
  const canVolunteer =
    hasRoomToVolunteer(event) &&
    event.organiserId !== access.memberId &&
    !event.chairIds.includes(access.memberId);

  const label = (c: CreditRow) => {
    const r = requirements.get(c.requirementId);
    if (!r) return null;
    const amount =
      r.kind === "hours" ? formatDuration(c.amount) : String(c.amount);
    return (
      <RequirementLabel key={`${c.requirementId}`} color={r.color}>
        {r.name} {amount}
      </RequirementLabel>
    );
  };
  const creditLine = (title: string, rows: CreditRow[]) =>
    rows.length > 0 && (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fg-muted">{title}</span>
        {rows.map(label)}
      </div>
    );

  const time = (at: Date, pattern: string) =>
    formatChapterTime(at, timeZone, pattern);
  const lastDay = new Date(event.ends.getTime() - (event.allDay ? DAY : 0));
  const sameDay =
    time(event.starts, "yyyy-MM-dd") === time(lastDay, "yyyy-MM-dd");
  const when = event.allDay
    ? sameDay
      ? time(event.starts, "EEE, MMM d")
      : `${time(event.starts, "EEE, MMM d")} – ${time(lastDay, "EEE, MMM d")}`
    : sameDay
      ? `${time(event.starts, "EEE, MMM d, h:mm a")} – ${time(event.ends, "h:mm a")}`
      : `${time(event.starts, "EEE, MMM d, h:mm a")} – ${time(event.ends, "EEE, MMM d, h:mm a")}`;

  const actions = (
    <>
      {canVolunteer && <VolunteerButton id={event.id} title={event.title} />}
      {editable && (
        <Link
          href={`/events/${event.id}/edit`}
          className={buttonClass("default", "control", "w-full lg:w-auto")}
        >
          <Pencil aria-hidden />
          Edit event
        </Link>
      )}
    </>
  );

  // One column on phones and tablets (who, credit, actions, facts, About);
  // on desktop the actions and facts sit in the right column.
  return (
    <Page title={event.title} width="list">
      {(canVolunteer || editable) && <NeedsJavaScript />}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr] lg:gap-x-8">
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1">
          {(organiser || chairs.length > 0) && (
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
                      <span className="font-semibold text-fg-default">
                        {c.name}
                      </span>
                    </span>
                  ))}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-col gap-2">
            {creditLine("Credit", event.attendCredit)}
            {creditLine("Extra credit for running it", event.runCredit)}
            {creditLine("Credit for drivers", event.driverCredit)}
          </div>
        </div>

        <aside
          aria-label="Event details"
          className="flex flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          {actions}
          <Facts when={when} event={event} />
        </aside>

        {description && (
          <section className="min-w-0 lg:col-start-1 lg:row-start-2">
            <h2 className={TYPE.sectionTitle}>About</h2>
            <div
              className={cn("mt-2", RICH_TEXT)}
              // Sanitised before it was saved (lib/rich-text.ts).
              dangerouslySetInnerHTML={{ __html: description }}
            />
          </section>
        )}
      </div>
    </Page>
  );
}

/** The facts box: when, where, and the attendance limit. */
function Facts({ when, event }: { when: string; event: EventDetail }) {
  return (
    <ul className="flex flex-col gap-3 rounded-md border border-border-default p-4">
      <Fact icon={<CalendarDays aria-hidden className="size-4" />}>{when}</Fact>
      {event.locations.map((l, i) => {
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
      {event.attendanceLimit !== null && (
        <Fact icon={<Users aria-hidden className="size-4" />}>
          Up to {event.attendanceLimit}{" "}
          {event.attendanceLimit === 1 ? "person" : "people"}
        </Fact>
      )}
    </ul>
  );
}

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-fg-muted">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  );
}
