import {
  CalendarDays,
  Car,
  ChevronRight,
  Clock,
  ExternalLink,
  Mail,
  Pencil,
  Repeat,
  Users,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { locationIcon } from "@/components/location-icon";
import { RequirementLabel } from "@/components/requirement-label";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { RICH_TEXT } from "@/components/rich-text-style";
import type { PickableMember } from "@/components/member-picker";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { repeatWords } from "@/lib/repeat";
import { TYPE } from "@/components/ui/type";
import { durationInWords, formatDuration } from "@/lib/duration";
import {
  ANSWER_WORDS,
  guestAnswersAreFresh,
  guestInitials,
  guestNameShown,
} from "@/lib/guests";
import { checkInWindow } from "@/lib/check-in-times";
import { linkHref } from "@/lib/locations";
import { richTextPreviewLinks, splitAtPreviews } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import { clockWords } from "@/lib/waking-hours";
import { googleTemplateUrl } from "@/server/add-to-calendar";
import { publicLinkOf } from "@/server/calendar-sharing";
import { getCalendar } from "@/server/calendars";
import {
  droppedBy,
  listCars,
  standingLine,
  standingOf,
} from "@/server/carpools";
import { getChapterSettings } from "@/server/chapter-settings";
import { canCloseEvent, closeState, membersCredited } from "@/server/closing";
import {
  anyWayOn,
  canRunCheckIn,
  getCheckInSettings,
  memberCheckIn,
  waysIn,
} from "@/server/check-in";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import {
  canEditEvent,
  runsEvent,
  canSeeEvent,
  descriptionForReading,
  getEvent,
  hasRoomToVolunteer,
  isFull,
  mayJoinEvent,
  requirementsById,
  seriesSummary,
  signUpContacts,
  signUpWindow,
  type CreditRow,
  type EventDetail,
  type Guest,
  type SignUpWindow,
} from "@/server/events";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { clashWith } from "@/server/free-time";
import { getCalendarConnection } from "@/server/google/member-calendar";
import {
  addingSettings,
  eventInGoogleCalendar,
  eventLink,
  MEMBER_WAIT_MS,
} from "@/server/google/member-copies";
import { keptPreviews } from "@/server/links/previews";
import { loadMemberNames, type MemberName } from "@/server/members/name";
import { loadPhotoUrls } from "@/server/members/photos";
import type { Access } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { pickerMembers } from "@/server/groups";
import { getLinkedSet, type LinkedSet } from "@/server/linked-events";
import { profileViewer } from "@/server/profile-fields";
import {
  closesSoon,
  getWaitlistSettings,
  loadWaitlist,
  standingOf as waitlistStanding,
  waitlistClosesAt,
} from "@/server/waitlist";
import { Page } from "../../../_shell/page-frame";
import { NeedsJavaScript } from "../needs-javascript";
import { MoreActions } from "../event-lifecycle";
import { CopyContacts } from "./copy-contacts";
import { GuestAnswersRefresh } from "./guest-answers";
import { GuestMenu } from "./guest-menu";
import {
  AddToCalendarMenu,
  AddToGoogleCalendarButton,
} from "./google-calendar-actions";
import { AddPeople, RowMenu } from "./list-changes";
import {
  SignUpActions,
  type CheckInAction,
  type SignUpState,
  type WaitlistView,
} from "./sign-up-actions";
import { ReopenEvent } from "./close/reopen-event";
import { FilesSection } from "./files-section";
import { LinkedEventsFact } from "./linked-events-fact";
import { ShareEvent, type EventLinks } from "./share-event";
import { VolunteerButton } from "./volunteer-button";

// An event's page: who runs it, what it gives, when and where, what it's
// about, and who's signed up. Members sign up, with a note if they like, and
// cancel while sign-ups are open; after it ends, those on the list send their
// attendance until it's closed. Whoever can edit the event gets Edit event,
// and they, the organiser and chairs copy everyone's emails or phone numbers;
// a member gets Volunteer to chair while there's room. Files and photos come
// later.
export const instant = false;

const DAY = 24 * 60 * 60 * 1000;
const GOOGLE_CALENDAR_SETTINGS = "/settings/google-calendar";

export default async function EventPage({ params }: PageProps<"/events/[id]">) {
  await requireFeature("events");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !access) notFound();
  const db = getDb();
  const event = await getEvent(db, id);
  // An event the member may not see answers as if it didn't exist.
  if (!event || !canSeeEvent(access, event)) notFound();
  const credits = [...event.attendCredit, ...event.driverCredit];
  const listed = event.signUps.map((s) => s.memberId);
  // Editing (Edit event, Cancel, Delete) follows the calendar; the organiser
  // and chairs always run it: its contacts, files and check-in.
  const editable = canEditEvent(access, event);
  const runs = runsEvent(access, event);
  const manages = editable || runs;
  const [
    { timeZone, cancelAfterStart },
    names,
    requirements,
    description,
    previews,
    photos,
    contacts,
    series,
  ] = await Promise.all([
    getChapterSettings(db),
    loadMemberNames(db, [
      ...(event.organiserId ? [event.organiserId] : []),
      ...(event.cancelled?.byId ? [event.cancelled.byId] : []),
      ...(event.closedById ? [event.closedById] : []),
      ...event.chairIds,
      ...listed,
    ]),
    requirementsById(
      db,
      credits.map((c) => c.requirementId),
    ),
    descriptionForReading(db, event),
    // Reading the page never reads a link: only previews HQ already has show.
    keptPreviews(db, richTextPreviewLinks(event.descriptionHtml)),
    loadPhotoUrls(db, listed, "small"),
    // Only the organisers copy contacts, so only they load them, and only
    // the ones each member lets them see.
    manages && event.signedUpIds.length > 0
      ? signUpContacts(db, access, event.signedUpIds)
      : { emails: [], phones: [] },
    event.seriesId ? seriesSummary(db, event.seriesId) : null,
  ]);
  const checkIn = await checkInAction(
    db,
    access,
    event,
    event.signedUpIds.includes(access.memberId),
    (d) => formatChapterTime(d, timeZone, "h:mm a"),
  );
  const carpools = await carpoolsLine(db, access, event.id);
  // While the switch is off the list shows no guests, but they still take spots.
  const guestsOn = await isOn(db, "guests", access);
  const guests = guestsOn ? event.guests : [];
  // The organiser and chairs add guests, with or without edit access.
  const addsGuests = guestsOn && runs && event.cancelled === null;
  const organiser = event.organiserId ? names.get(event.organiserId) : null;
  const cancelledBy = event.cancelled?.byId
    ? names.get(event.cancelled.byId)
    : null;
  const chairs = event.chairIds.flatMap((c) => names.get(c) ?? []);
  const loadedAt = now();
  // Closing: those who can close it get Close event once it ends, then
  // Reopen event… once it's closed.
  const closing = closeState(event);
  const closer = !event.cancelled && canCloseEvent(access, event);
  const credited =
    closer && closing !== "open" ? await membersCredited(db, event.id) : 0;
  const window = signUpWindow(event, loadedAt);
  const mine = event.signUps.find((s) => s.memberId === access.memberId);
  const signedUp = event.signedUpIds.includes(access.memberId);
  const calendar = event.calendarId
    ? await getCalendar(db, event.calendarId)
    : null;
  const links: EventLinks | null = (await isOn(db, "calendar-sharing", access))
    ? {
        title: event.title,
        members: eventLink(event.id),
        public: await publicLinkOf(db, access, event),
        privateCalendar:
          event.calendarWhoCanSee === "everyone"
            ? null
            : (calendar?.name ?? null),
      }
    : null;
  // The member's own Google Calendar: whether the event is in it, and how
  // it gets there once they've signed up.
  const reading = await isOn(db, "calendar-reading", access);
  const linked = (await isOn(db, "linked-events", access))
    ? await getLinkedSet(db, event.id, access)
    : null;
  const connection = reading
    ? await getCalendarConnection(db, access.memberId)
    : null;
  const [adding, inGoogle, clash] = connection
    ? await Promise.all([
        addingSettings(db, access.memberId),
        eventInGoogleCalendar(db, access.memberId, event.id, {
          // Past this the page shows without the "In your Google Calendar" line.
          timeoutMs: MEMBER_WAIT_MS,
        }),
        // A clash matters only for an event still to come.
        !event.cancelled && event.ends > loadedAt
          ? clashWith(db, access.memberId, event, { timeoutMs: MEMBER_WAIT_MS })
          : null,
      ])
    : [null, null, null];
  // Adding events (`calendar-adding`) is how a connected member's events
  // reach Google; without it, or without a connection, they save it
  // themselves.
  const addButton =
    signedUp && adding?.allowed && !adding.on && !adding.stopped && !inGoogle;
  // Without HQ adding events, or without Google's permission for it, they
  // save it themselves.
  const addMenu = signedUp && !adding?.allowed;
  const googleUrl = addMenu ? await googleTemplateUrl(db, event.id) : null;
  const at = (d: Date) => time(d, "EEE, MMM d 'at' h:mm a");
  // Placeholder copy, not yet worded by the designer.
  const opens =
    window.state === "not-open" ? `Sign-ups open ${at(window.opensAt)}` : "";
  // Someone already on the list keeps their spot, and can still leave it,
  // after who can sign up changes.
  const mayJoin = mayJoinEvent(access, event);
  const closedBy = event.closedById ? names.get(event.closedById) : null;
  const state: SignUpState = event.closedAt
    ? {
        window: "closed",
        waiting: closing === "waiting",
        under:
          closing === "closed"
            ? `Closed ${time(event.closedAt, "EEE, MMM d")}${closedBy ? ` by ${closedBy.name}` : ""}`
            : signedUp && !closer
              ? "Your hours and credit count once the close is approved."
              : null,
      }
    : !mayJoin && !signedUp
      ? { window: "not-allowed" }
      : window.state === "not-open"
        ? { window: "not-open", opens }
        : { window: window.state, signedUp, full: isFull(event) };
  const waiting = await waitingList(db, access, event, loadedAt, (d) =>
    time(d, "h:mm a EEE, MMM d"),
  );
  // Anyone who can edit the event changes its list, at any time until it
  // closes.
  const changeable =
    editable && waiting !== null && !event.cancelled && !event.closedAt;
  const addable = changeable
    ? (
        await profileViewer(db, access).then((viewer) =>
          pickerMembers(db, viewer, { withoutAccount: true }),
        )
      )
        .filter((m) => !event.signedUpIds.includes(m.id))
        .map((m) => ({
          id: m.id,
          name: m.name,
          initials: m.initials,
          detail: m.detail,
        }))
    : [];
  const canVolunteer =
    !event.cancelled &&
    mayJoin &&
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

  function time(d: Date, pattern: string) {
    return formatChapterTime(d, timeZone, pattern);
  }
  const sent = event.attendance.find((a) => a.memberId === access.memberId);
  // Checking in already says they came, so there's nothing to send.
  const attendance =
    signedUp &&
    !event.closedAt &&
    loadedAt >= event.ends &&
    !(await memberCheckIn(db, event.id, access.memberId))
      ? {
          sent: sent ?? null,
          defaults: event.allDay
            ? { arrived: null, left: null }
            : {
                arrived: time(event.starts, "HH:mm"),
                left: time(event.ends, "HH:mm"),
              },
        }
      : null;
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

  // "3:00–5:20 PM": the am or pm once, at the end, when both ends share it.
  const clashTimes = (c: NonNullable<typeof clash>) => {
    if (c.allDay) return "";
    const day = time(c.starts, "yyyy-MM-dd") === time(c.ends, "yyyy-MM-dd");
    if (!day) {
      return `, ${time(c.starts, "EEE, MMM d, h:mm a")} – ${time(c.ends, "EEE, MMM d, h:mm a")}`;
    }
    const shared = time(c.starts, "a") === time(c.ends, "a");
    return `, ${time(c.starts, shared ? "h:mm" : "h:mm a")}–${time(c.ends, "h:mm a")}`;
  };

  const look = (variant: "default" | "invisible") => ({
    variant,
    className: variant === "default" ? "lg:hidden" : "hidden lg:flex",
  });
  const calendarActions = (["default", "invisible"] as const).map((variant) =>
    addButton ? (
      <AddToGoogleCalendarButton
        key={variant}
        id={event.id}
        {...look(variant)}
      />
    ) : addMenu && googleUrl ? (
      <AddToCalendarMenu
        key={variant}
        googleUrl={googleUrl}
        fileUrl={`/events/${event.id}/calendar.ics`}
        connectUrl={reading && !connection ? GOOGLE_CALENDAR_SETTINGS : null}
        {...look(variant)}
      />
    ) : null,
  );

  const reopen = closer && closing !== "open" && (
    <ReopenEvent
      eventId={event.id}
      closed={closing === "closed"}
      credited={credited}
    />
  );
  // Under the facts on desktop, as the page's other actions.
  const actions = (links ||
    canVolunteer ||
    editable ||
    addsGuests ||
    addButton ||
    addMenu ||
    reopen) && (
    <div className="flex flex-col gap-2 lg:order-3">
      {calendarActions}
      {canVolunteer && <VolunteerButton id={event.id} title={event.title} />}
      {editable && (
        <Link
          href={`/events/${event.id}/edit`}
          className={buttonClass("default", "control", "w-full")}
        >
          <Pencil aria-hidden />
          Edit event
        </Link>
      )}
      {links &&
        (["default", "invisible"] as const).map((variant) => (
          <ShareEvent key={variant} links={links} {...look(variant)} />
        ))}
      {(editable || addsGuests) && (
        <MoreActions
          editable={editable}
          event={{
            id: event.id,
            day: time(event.starts, "EEE, MMM d"),
            inSeries: event.seriesId !== null,
            cancelled: event.cancelled !== null,
            cancellable: cancelAfterStart || now() < event.starts,
          }}
          guests={
            addsGuests
              ? {
                  calendarName: calendar?.name ?? null,
                  spotsLeft:
                    event.attendanceLimit === null
                      ? null
                      : Math.max(event.attendanceLimit - event.spotsTaken, 0),
                }
              : null
          }
        />
      )}
      {/* Where Delete goes: last of the actions on desktop, under the
          page's last box elsewhere. */}
      {reopen && <div className="hidden lg:contents">{reopen}</div>}
    </div>
  );

  // One column on phones and tablets (who, credit, actions, facts, About);
  // on desktop the actions and facts sit in the right column.
  // How it repeats: "Repeats every Tuesday", and where the series ends.
  const repeats =
    event.repeat !== "none" && series
      ? {
          words: `Repeats ${repeatWords(event.repeat, time(event.starts, "yyyy-MM-dd")).replace(/^Every/, "every")}`,
          until: `Until ${time(series.lastStarts, "EEE, MMM d")} · ${series.events} events`,
        }
      : null;

  return (
    <Page
      title={event.title}
      width="list"
      sub={
        (event.cancelled || event.changedAlone || closing === "closed") && (
          <>
            {event.cancelled && (
              <StatusLabel variant="danger">Cancelled</StatusLabel>
            )}
            {closing === "closed" && (
              <StatusLabel variant="done">Closed</StatusLabel>
            )}
            {event.changedAlone && (
              <StatusLabel>Changed for this date only</StatusLabel>
            )}
          </>
        )
      }
    >
      {((window.state === "open" && !event.cancelled) ||
        attendance ||
        canVolunteer ||
        editable) && <NeedsJavaScript />}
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
            {creditLine("Credit for drivers", event.driverCredit)}
          </div>
        </div>

        <aside
          aria-label="Event details"
          className="flex flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          {event.cancelled && (
            <Flash variant="info">
              <span className="block">
                <strong className="font-semibold">
                  {cancelledBy?.name ?? "An organiser"}
                </strong>{" "}
                cancelled this event on {time(event.cancelled.at, "EEE, MMM d")}
                .
              </span>
              {event.cancelled.message && (
                <span className="block">
                  &ldquo;{event.cancelled.message}&rdquo;
                </span>
              )}
            </Flash>
          )}
          {clash && (
            <Flash variant="attention">
              <span className="block">
                {`Clashes with ${clash.title}${clashTimes(clash)}`}
              </span>
              <span className="block">From your Google Calendar</span>
            </Flash>
          )}
          {waiting?.heldUntil && (
            // On desktop the action box says it.
            <Flash variant="attention" icon={Clock} className="lg:hidden">
              <strong className="block font-semibold">
                A spot opened for you.
              </strong>
              <span className="block">
                Accept it by {waiting.heldUntil}, or it goes to the next person
                on the waiting list.
              </span>
            </Flash>
          )}
          {!event.cancelled && (
            <SignUpActions
              waitlist={waiting?.view ?? null}
              id={event.id}
              state={state}
              attendance={attendance}
              note={{
                text: mine?.note ?? "",
                forEveryone: mine?.noteForEveryone ?? false,
              }}
              checkIn={checkIn}
              closing={
                !closer
                  ? null
                  : closing === "waiting"
                    ? "open-closing"
                    : closing === "open" && loadedAt >= event.ends
                      ? "close"
                      : null
              }
              riders={carpools?.riders ?? 0}
            />
          )}
          {actions}
          <Facts
            when={when}
            event={event}
            calendar={calendar}
            inGoogle={inGoogle?.calendarName ?? null}
            window={window}
            opens={opens}
            locks={at}
            repeats={repeats}
            carpools={carpools?.line ?? null}
            guests={guests.filter((g) => g.answer !== "no").length}
            waiting={waiting?.count ?? 0}
            heldUntil={waiting?.heldUntil ?? null}
            linked={linked}
          />
        </aside>

        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-2">
          {description && (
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
          )}
          <SignUpList
            event={event}
            names={names}
            photos={photos}
            viewer={access.memberId}
            editable={manages}
            contacts={contacts}
            guests={guests}
            answers={
              guests.some((g) => g.email) &&
              !event.cancelled &&
              !event.closedAt &&
              !guestAnswersAreFresh(event.guestAnswersReadAt, loadedAt) && (
                <GuestAnswersRefresh
                  eventId={event.id}
                  readAt={
                    event.guestAnswersReadAt &&
                    time(event.guestAnswersReadAt, "h:mm a EEE, MMM d")
                  }
                />
              )
            }
            addable={changeable ? addable : null}
            links={manages ? links : null}
          />
          <FilesSection
            eventId={event.id}
            editable={manages}
            started={now() >= event.starts}
          />
          {reopen && <div className="lg:hidden">{reopen}</div>}
        </div>
      </div>
      {/* The sticky bar's room at the end of the page. */}
      {!event.cancelled && <div aria-hidden className="h-[69px] lg:hidden" />}
    </Page>
  );
}

/**
 * Check-in's action on the page: from when check-in opens until the event
 * ends, the people who run it open the check-in screen; while it's open, a
 * member who may check in gets "Check in", and once they have, when.
 */
async function checkInAction(
  db: ReturnType<typeof getDb>,
  access: Access,
  event: EventDetail,
  signedUp: boolean,
  clock: (at: Date) => string,
): Promise<CheckInAction> {
  if (!(await isOn(db, "check-in", access))) return null;
  const settings = await getCheckInSettings(db);
  if (!anyWayOn(settings)) return null;
  const at = now();
  const window = checkInWindow(event, at);
  if (canRunCheckIn(access, event) && at >= window.opensAt && at < event.ends) {
    return { kind: "run" };
  }
  const checkedIn = await memberCheckIn(db, event.id, access.memberId);
  if (checkedIn) return { kind: "done", time: clock(checkedIn) };
  if (window.state !== "open" || !(signedUp || settings.withoutSignUp)) {
    return null;
  }
  // At an event that only meets on a call, the code on the organiser's screen
  // isn't pointed at with a camera: the sheet offers only the typed code.
  const ways = waysIn(settings, event);
  return {
    kind: "scan",
    scan: ways.scan && !ways.online,
    typed: ways.typed,
    photo: ways.photo,
  };
}

/**
 * The event's waiting list as the member sees it: how many are on it, the
 * spot held for them, and, while it's open (until sign-ups lock, or the
 * start), where they stand and what joining offers. Null while the
 * waiting list is switched off.
 */
async function waitingList(
  db: ReturnType<typeof getDb>,
  access: Access,
  event: EventDetail,
  at: Date,
  when: (d: Date) => string,
): Promise<{
  count: number;
  heldUntil: string | null;
  view: WaitlistView | null;
} | null> {
  if (!(await isOn(db, "waiting-list", access))) return null;
  const [list, settings] = await Promise.all([
    loadWaitlist(db, event.id),
    getWaitlistSettings(db),
  ]);
  const open =
    !event.cancelled && !event.closedAt && at < waitlistClosesAt(event);
  if (!open) return { count: list.length, heldUntil: null, view: null };
  const standing = waitlistStanding(list, access.memberId);
  const heldUntil =
    standing.kind === "held" && standing.holdUntil > at
      ? when(standing.holdUntil)
      : null;
  const hours = durationInWords(Math.round(settings.holdHours * 60));
  const counting = `counting only ${clockWords(settings.waking.start)} to ${clockWords(settings.waking.end)}`;
  return {
    count: list.length,
    heldUntil,
    view: {
      standing: heldUntil
        ? {
            kind: "held",
            acceptBy: `Accept it by ${heldUntil}, or it goes to the next person on the waiting list.`,
          }
        : standing.kind === "waiting"
          ? {
              kind: "waiting",
              place: standing.place,
              how: closesSoon(event, at)
                ? "Sign-ups close soon, so the next spot is yours at once."
                : standing.askFirst && settings.askFirst
                  ? "HQ asks you first when a spot opens."
                  : "You get the next spot at once.",
            }
          : { kind: "none", nextPlace: list.length + 1 },
      askFirstHint: settings.askFirst
        ? `HQ holds the spot for you for ${hours}, ${counting}. In the last 3 hours before sign-ups close, you're moved in at once.`
        : null,
    },
  };
}

/**
 * The Carpools row's second line, where the member stands, and how many ride
 * with them; null while carpools are off.
 */
async function carpoolsLine(
  db: ReturnType<typeof getDb>,
  access: Access,
  eventId: string,
): Promise<{ line: string; riders: number } | null> {
  if (!(await isOn(db, "carpools", access))) return null;
  const [cars, dropped] = await Promise.all([
    listCars(db, eventId),
    droppedBy(db, eventId, access.memberId),
  ]);
  const standing = standingOf(cars, access.memberId, dropped);
  const driver =
    standing.kind === "riding"
      ? (await loadMemberNames(db, [standing.driverId])).get(standing.driverId)
      : null;
  const own = cars.find((c) => c.driverId === access.memberId);
  return {
    line: standingLine(standing, driver?.name ?? null),
    riders: own?.riderIds.length ?? 0,
  };
}

/** The facts box: when, where, and how many are signed up. */
function Facts({
  when,
  event,
  calendar,
  inGoogle,
  window,
  opens,
  locks,
  repeats,
  carpools,
  guests,
  waiting,
  heldUntil,
  linked,
}: {
  /** How many guests take a spot; 0 while guests are off. */
  guests: number;
  /** The linked set the event is in, if any. */
  linked: LinkedSet | null;
  /** How many are on the waiting list. */
  waiting: number;
  /** When the spot held for the member ends, while one is. */
  heldUntil: string | null;
  repeats: { words: string; until: string } | null;
  /** The Carpools row's second line, or null while carpools are off. */
  carpools: string | null;
  when: string;
  event: EventDetail;
  calendar: { name: string; color: string } | null;
  /** The member's Google calendar the event is in, if it is. */
  inGoogle: string | null;
  window: SignUpWindow;
  opens: string;
  locks: (at: Date) => string;
}) {
  const count = event.spotsTaken;
  const spots =
    (event.attendanceLimit === null
      ? `${count} signed up`
      : `${count} of ${event.attendanceLimit} signed up`) +
    (waiting > 0 ? ` · ${waiting} waiting` : "");
  const when2 =
    window.state === "locked"
      ? "Sign-ups are locked"
      : window.state === "not-open"
        ? opens
        : event.signUpsLockAt && `Sign-ups lock ${locks(event.signUpsLockAt)}`;
  return (
    <ul className="flex flex-col gap-3 rounded-md border border-border-default p-4 lg:order-2">
      <Fact icon={<CalendarDays aria-hidden className="size-4" />}>{when}</Fact>
      {repeats && (
        <Fact icon={<Repeat aria-hidden className="size-4" />}>
          <span className="block">{repeats.words}</span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {repeats.until}
          </span>
        </Fact>
      )}
      {linked && linked.total > 1 && (
        <LinkedEventsFact eventId={event.id} set={linked} />
      )}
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
      <Fact icon={<Users aria-hidden className="size-4" />}>
        <span className="block">{spots}</span>
        {guests > 0 && (
          <span className={cn("block text-fg-muted", TYPE.small)}>
            Includes {guests} {guests === 1 ? "guest" : "guests"}
          </span>
        )}
        {heldUntil && (
          <span className={cn("block text-fg-muted", TYPE.small)}>
            Held for you until {heldUntil}
          </span>
        )}
        {when2 && (
          <span className={cn("block text-fg-muted", TYPE.small)}>{when2}</span>
        )}
      </Fact>
      {carpools && (
        <li>
          <Link
            href={`/events/${event.id}/carpools`}
            className="-m-1 flex items-start gap-3 rounded-md p-1 hover:bg-control-hover"
          >
            <Car aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1">
              <span className="block">Carpools</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {carpools}
              </span>
            </span>
            <ChevronRight
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-fg-muted"
            />
          </Link>
        </li>
      )}
      {calendar && (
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
      )}
    </ul>
  );
}

/**
 * One guest: a mail square for someone invited by email, initials for
 * someone added by name. The people who run the event see the address and
 * get a menu to change the answer or take them off.
 */
function GuestRow({ guest, organiser }: { guest: Guest; organiser: boolean }) {
  const name = guestNameShown(guest, organiser);
  const email =
    organiser && guest.email && name !== guest.email ? guest.email : null;
  return (
    <li className="flex items-start gap-3 border-border-muted px-4 py-3 not-first:border-t">
      {guest.email ? (
        <SquareAvatar icon={Mail} size={32} />
      ) : (
        <MemberAvatar initials={guestInitials(guest.name)} size={32} />
      )}
      <div className="min-w-0 flex-1 self-center">
        <span
          className={cn(
            "block font-semibold break-words",
            guest.answer === "no" && "text-fg-muted",
          )}
        >
          {name}
        </span>
        <p className={cn("text-fg-muted", TYPE.small)}>
          {email && `${email} · `}
          {ANSWER_WORDS[guest.answer]}
        </p>
      </div>
      <StatusLabel className="self-center">Guest</StatusLabel>
      {organiser && (
        <GuestMenu
          guest={{
            id: guest.id,
            name,
            answer: guest.answer,
            inGoogle: guest.email !== null,
          }}
        />
      )}
    </li>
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

/**
 * Everyone who signed up, in the order they did, cancelled ones marked and
 * kept. Notes show to their writer, to the organisers, and to members
 * signed up when the writer chose everyone on the list.
 */
function SignUpList({
  event,
  names,
  photos,
  viewer,
  editable,
  contacts,
  guests,
  answers,
  addable,
  links,
}: {
  guests: Guest[];
  /** Reads old answers again from Google, shown under the guests. */
  answers: ReactNode;
  /** Who can be added, for someone changing the list; null for everyone else. */
  addable: PickableMember[] | null;
  /** For the organisers, to share it while nobody has signed up. */
  links: EventLinks | null;
  event: EventDetail;
  names: Map<string, MemberName>;
  photos: Map<string, string>;
  viewer: string;
  editable: boolean;
  contacts: { emails: string[]; phones: string[] };
}) {
  const viewerSignedUp = event.signedUpIds.includes(viewer);
  // Every note is for the organiser and the event's chairs, as its writer
  // was told; being able to edit the event doesn't widen that.
  const organises =
    event.organiserId === viewer || event.chairIds.includes(viewer);
  // Guests who haven't said no take a spot, and are counted.
  const spoken = guests.filter((g) => g.answer !== "no");
  return (
    <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
      {/* The aside drops under the title when there isn't room beside it. */}
      <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>Sign-up list</h2>
        <Counter>
          {spoken.length > 0
            ? `${event.signedUpIds.length} ${event.signedUpIds.length === 1 ? "member" : "members"} · ${spoken.length} ${spoken.length === 1 ? "guest" : "guests"}`
            : event.signedUpIds.length}
        </Counter>
        {editable && (
          <span className="ml-auto flex items-center gap-2">
            {addable && (
              <span className="hidden md:contents">
                <AddPeople
                  eventId={event.id}
                  members={addable}
                  limit={event.attendanceLimit}
                  taken={event.spotsTaken}
                />
              </span>
            )}
            <CopyContacts emails={contacts.emails} phones={contacts.phones} />
          </span>
        )}
      </div>
      <ul>
        {/* Guests come first, so the organiser finds them at the top of a long list. */}
        {guests.map((g) => (
          <GuestRow key={g.id} guest={g} organiser={editable} />
        ))}
        {answers}
        {event.signUps.length === 0 && guests.length === 0 && (
          <li className="flex min-h-11 items-center gap-2 px-4 py-3 text-fg-muted">
            No one has signed up yet.
            {links && <ShareEvent links={links} variant="link" />}
          </li>
        )}
        {event.signUps.map((s) => {
          const name = names.get(s.memberId);
          if (!name) return null;
          const own = s.memberId === viewer;
          const showNote =
            s.note &&
            (own || organises || (viewerSignedUp && s.noteForEveryone));
          return (
            <li
              key={s.memberId}
              className="flex items-start gap-3 border-border-muted px-4 py-3 not-first:border-t"
            >
              <MemberAvatar
                initials={name.initials}
                size={32}
                photoUrl={photos.get(s.memberId)}
              />
              <div className="min-w-0 flex-1 self-center">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "font-semibold",
                      s.cancelled && "text-fg-muted",
                    )}
                  >
                    {name.name}
                  </span>
                  {own && <StatusLabel variant="accent">You</StatusLabel>}
                  {s.cancelled && <StatusLabel>Cancelled</StatusLabel>}
                </div>
                {showNote && (
                  <p className={cn("line-clamp-2 text-fg-muted", TYPE.small)}>
                    &ldquo;{s.note}&rdquo;
                  </p>
                )}
              </div>
              {addable && !s.cancelled && (
                <RowMenu
                  eventId={event.id}
                  memberId={s.memberId}
                  name={name.name}
                />
              )}
            </li>
          );
        })}
        {addable && (
          <li className="border-t border-border-muted px-4 py-3 md:hidden">
            <AddPeople
              eventId={event.id}
              members={addable}
              limit={event.attendanceLimit}
              taken={event.spotsTaken}
              row
            />
          </li>
        )}
      </ul>
    </section>
  );
}
