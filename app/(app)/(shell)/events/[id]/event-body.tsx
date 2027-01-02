import { isUuid } from "@/lib/uuid";
import {
  CalendarDays,
  Car,
  ChevronRight,
  Clock,
  Mail,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import Link from "next/link";
import type { PickableMember } from "@/components/member-picker";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { Flash } from "@/components/ui/flash";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import {
  ANSWER_WORDS,
  guestAnswersAreFresh,
  guestInitials,
  guestNameShown,
} from "@/lib/guests";
import { checkInWindow } from "@/lib/check-in-times";
import { ordinal } from "@/lib/leaderboard";
import { richTextPreviewLinks } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import { PASSED_OVER, ROOM_NOW } from "@/lib/waiting-words";
import { googleTemplateUrl } from "@/server/add-to-calendar";
import { publicLinkOf } from "@/server/calendar-sharing";
import { getCalendar, mayBeOnGoogle } from "@/server/calendars";
import {
  droppedBy,
  listCars,
  standingLine,
  standingOf,
} from "@/server/carpools";
import { getChapterSettings } from "@/server/chapter-settings";
import {
  canCloseEvent,
  closedOutcome,
  closeState,
  membersCredited,
} from "@/server/closing";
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
  requirementsById,
  seriesSummary,
  signUpContacts,
  type EventDetail,
  type Guest,
  type SignUpWindow,
} from "@/server/events";
import { memberStanding, type MemberStanding } from "@/server/event-standing";
import { createErrorClient } from "@/server/errors";
import { canLinkMinutes, getEventMinutes } from "@/server/event-minutes";
import { withParticipants } from "@/server/event-participants";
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
import { pickerSetup } from "@/server/google/picker";
import { keptPreviews } from "@/server/links/previews";
import { eventChatsFor } from "@/server/messages/event-chats";
import {
  loadMemberNames,
  loadNamesOrFormer,
  organiserOf,
  type MemberName,
} from "@/server/members/name";
import { loadPhotoUrls } from "@/server/members/photos";
import type { Access } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { nextWaitingDate } from "@/server/suggestions";
import { positionAccountsOf } from "@/server/shared-files/check";
import { pickerMembers } from "@/server/groups";
import { getLinkedSet, type LinkedSet } from "@/server/linked-events";
import { profileViewer } from "@/server/profile-fields";
import {
  askFirstHint,
  closesSoon,
  getWaitlistSettings,
  loadWaitlist,
  waitlistClosesAt,
  type WaitlistEntry,
} from "@/server/waitlist";
import { NeedsJavaScript } from "../needs-javascript";
import { MoreActions } from "../event-lifecycle";
import { ChatButton } from "./chat-button";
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
import {
  AboutEvent,
  CalendarFact,
  CreditLine,
  EditEventLink,
  EVENT_ACTIONS,
  EventPeople,
  eventTimes,
  Fact,
  LocationFacts,
  RepeatFact,
  repeatsWords,
} from "./event-parts";
import { LinkedEventsFact } from "./linked-events-fact";
import {
  LinkMinutesButton,
  MinutesBox,
  MinutesFailed,
  type MinutesLinking,
  type MinutesShown,
} from "./minutes";
import { ShareEvent, type EventLinks } from "./share-event";
import { VolunteerButton } from "./volunteer-button";

// An event's page: who runs it, what it gives, when and where, what it's
// about, and who's signed up. Members sign up, with a note if they like, and
// cancel while sign-ups are open; after it ends, those on the list send their
// attendance until it's closed. Whoever can edit the event gets Edit event,
// and they, the organiser and chairs copy everyone's emails or phone numbers;
// a member gets Volunteer to chair while there's room. Files and photos come
// later. The page and the details panel beside Notifications show the same
// body; in the panel it's arranged as on phones, with the sign-up bar in the
// panel's footer.

/** What the page shows: a suggestion has a page of its own. */
export type EventPage =
  | { kind: "redirect"; to: string }
  | { kind: "suggestion"; event: EventDetail; access: Access }
  | {
      kind: "event";
      title: string;
      /** The labels under the title. */
      sub: ReactNode;
      body: ReactNode;
      /** Whether the sticky sign-up bar is there, to leave room for it. */
      bar: boolean;
    };

const GOOGLE_CALENDAR_SETTINGS = "/settings/google-calendar";

/**
 * An event's page; null when it's not there or the member may not see it,
 * which look the same. `nextSuggestion` moves on to the next suggestion
 * waiting, after one is approved or declined.
 */
export async function eventPage(
  id: string,
  { nextSuggestion = false }: { nextSuggestion?: boolean } = {},
): Promise<EventPage | null> {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!isUuid(id) || !access) return null;
  const db = getDb();
  const event = await getEvent(db, id);
  if (!event || !canSeeEvent(access, event)) return null;
  if (event.suggestion) {
    const next = nextSuggestion && (await nextWaitingDate(db, access, event));
    if (next) return { kind: "redirect", to: `/events/${next}` };
    return { kind: "suggestion", event, access };
  }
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
  const organiser = await organiserOf(db, event);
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
  const waitlist = (await isOn(db, "waiting-list", access))
    ? await loadWaitlist(db, event.id)
    : null;
  const standing = memberStanding(
    access,
    { ...event, cancelled: event.cancelled !== null },
    waitlist,
    loadedAt,
  );
  // Someone already on the list keeps their spot, and can still leave it,
  // after who can sign up changes.
  const { window, signedUp, mayJoin } = standing;
  const mine = event.signUps.find((s) => s.memberId === access.memberId);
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
  const opens =
    window.state === "not-open" ? `Sign-ups open ${at(window.opensAt)}` : "";
  const tell =
    organiser?.inChapter &&
    event.organiserId !== access.memberId &&
    loadedAt < event.ends
      ? ` If you can't come, tell ${organiser.name}.`
      : "";
  const cantCancel = `${
    window.state === "not-open"
      ? "Sign-ups aren't open yet."
      : "Sign-ups are locked."
  }${tell}`;
  const closedBy = event.closedById ? names.get(event.closedById) : null;
  // After closing, someone who was on the list reads what it decided for
  // them, in place of who closed it.
  const outcome =
    closing === "closed"
      ? await closedOutcome(
          db,
          access,
          event,
          organiser?.inChapter && event.organiserId !== access.memberId
            ? organiser.name
            : null,
        )
      : null;
  const state: SignUpState = event.closedAt
    ? {
        window: "closed",
        waiting: closing === "waiting",
        outcome,
        under:
          closing === "closed" && !outcome && closer
            ? `Closed ${time(event.closedAt, "EEE, MMM d")}${closedBy ? ` by ${closedBy.name}` : ""}`
            : closing === "waiting" && signedUp && !closer
              ? "Hours and credit count once the close is approved."
              : null,
      }
    : !mayJoin && !signedUp
      ? {
          window: "not-allowed",
          under:
            standing.waiting?.kind === "waiting"
              ? PASSED_OVER
              : "It's for some members only.",
        }
      : window.state === "not-open"
        ? { window: "not-open", signedUp, opens, under: cantCancel }
        : window.state === "locked"
          ? {
              window: "locked",
              signedUp,
              full: standing.full,
              under: cantCancel,
            }
          : { window: "open", signedUp, full: standing.full };
  const waiting =
    waitlist &&
    (await waitingList(db, event, waitlist, standing, loadedAt, (d) =>
      time(d, "h:mm a EEE, MMM d"),
    ));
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
  const when = eventTimes(event, timeZone);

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
    className: variant === "default" ? "page-lg:hidden" : "hidden page-lg:flex",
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

  const minutes = await minutesOf(db, access, event, timeZone);
  // Under the facts on phones and tablets, before About on desktop.
  const minutesBox = (className: string) =>
    minutes === "failed" ? (
      <MinutesFailed className={className} />
    ) : (
      minutes?.shown && (
        <MinutesBox
          minutes={minutes.shown}
          linking={minutes.linking}
          className={className}
        />
      )
    );
  // Once minutes are linked, the box's own menu changes them.
  const linkable =
    minutes !== "failed" && minutes && !minutes.shown ? minutes.linking : null;
  const hasMenu = editable || addsGuests;
  // With participants, only cancelling is offered; deleting comes after.
  const deletable =
    event.cancelled !== null ||
    !(await withParticipants(db, [event.id])).has(event.id);

  const reopen = closer && closing !== "open" && (
    <ReopenEvent
      eventId={event.id}
      closed={closing === "closed"}
      credited={credited}
    />
  );
  // Nothing is read for it while Messages is off.
  const chat = (await eventChatsFor(db, access, [event.id])).get(event.id);
  // Under the facts on desktop, as the page's other actions.
  const actions = (chat ||
    links ||
    canVolunteer ||
    editable ||
    addsGuests ||
    linkable ||
    addButton ||
    addMenu ||
    reopen) && (
    <div className={EVENT_ACTIONS}>
      {chat && (
        <ChatButton key={`${chat.id} ${chat.isIn}`} id={event.id} chat={chat} />
      )}
      {calendarActions}
      {canVolunteer && <VolunteerButton id={event.id} title={event.title} />}
      {editable && <EditEventLink id={event.id} />}
      {links &&
        (["default", "invisible"] as const).map((variant) => (
          <ShareEvent key={variant} links={links} {...look(variant)} />
        ))}
      {linkable &&
        (["default", "invisible"] as const).map(
          (variant) =>
            // On phones and tablets it's in the More actions menu when there is one.
            (variant === "invisible" || !hasMenu) && (
              <LinkMinutesButton
                key={variant}
                linking={linkable}
                {...look(variant)}
              />
            ),
        )}
      {hasMenu && (
        <MoreActions
          editable={editable}
          minutes={linkable}
          event={{
            id: event.id,
            day: time(event.starts, "EEE, MMM d"),
            inSeries: event.seriesId !== null,
            cancelled: event.cancelled !== null,
            cancellable: cancelAfterStart || now() < event.starts,
            deletable,
          }}
          guests={
            addsGuests
              ? {
                  // HQ's own private calendar sends them when it's kept off its own.
                  calendarName:
                    calendar &&
                    mayBeOnGoogle(event, event.calendarWhoCanSee === "everyone")
                      ? calendar.name
                      : null,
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
      {reopen && <div className="hidden page-lg:contents">{reopen}</div>}
    </div>
  );

  // One column on phones and tablets (who, credit, actions, facts, About);
  // on desktop the actions and facts sit in the right column.
  // How it repeats: "Repeats every Tuesday", and where the series ends.
  const repeats = repeatsWords(event, series, timeZone);

  return {
    kind: "event",
    title: event.title,
    sub: (event.cancelled || event.changedAlone || closing === "closed") && (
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
    ),
    body: (
      <>
        {((window.state === "open" && !event.cancelled) ||
          attendance ||
          canVolunteer ||
          editable) && <NeedsJavaScript />}
        <div className="grid gap-6 page-lg:grid-cols-[minmax(0,1fr)_320px] page-lg:grid-rows-[auto_1fr] page-lg:gap-x-8">
          <div className="flex min-w-0 flex-col gap-4 page-lg:col-start-1">
            <EventPeople organiser={organiser} chairs={chairs} />
            <div className="flex flex-col gap-2">
              <CreditLine
                title="Credit"
                rows={event.attendCredit}
                requirements={requirements}
              />
              <CreditLine
                title="Credit for drivers"
                rows={carpools ? event.driverCredit : []}
                requirements={requirements}
              />
            </div>
          </div>

          <aside
            aria-label="Event details"
            className="flex min-w-0 flex-col gap-4 page-lg:col-start-2 page-lg:row-span-2 page-lg:row-start-1"
          >
            {event.cancelled && (
              <Flash variant="info">
                <span className="block">
                  <strong className="font-semibold">
                    {cancelledBy?.name ?? "An organiser"}
                  </strong>{" "}
                  cancelled this event on{" "}
                  {time(event.cancelled.at, "EEE, MMM d")}.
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
              <Flash
                variant="attention"
                icon={Clock}
                className="page-lg:hidden"
              >
                <strong className="block font-semibold">
                  A spot opened for you.
                </strong>
                <span className="block">
                  Accept by {waiting.heldUntil}, or it goes to the next person.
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
              under={
                // The action box is gone from a cancelled event, and a held spot
                // has a line of its own.
                "under" in state &&
                state.window !== "closed" &&
                !event.cancelled &&
                !waiting?.heldUntil &&
                (signedUp || state.window === "not-allowed")
                  ? state.under
                  : null
              }
              locks={at}
              repeats={repeats}
              carpools={carpools?.line ?? null}
              guests={guests.filter((g) => g.answer !== "no").length}
              waiting={waiting?.count ?? 0}
              heldUntil={waiting?.heldUntil ?? null}
              inLine={
                (state.window === "open" || state.window === "not-open") &&
                !signedUp &&
                waiting?.view?.standing.kind === "waiting"
                  ? waiting.view.standing
                  : null
              }
              linked={linked}
            />
            {minutesBox("page-lg:hidden")}
          </aside>

          <div className="flex min-w-0 flex-col gap-6 page-lg:col-start-1 page-lg:row-start-2">
            {minutesBox("hidden page-lg:block")}
            <AboutEvent description={description} previews={previews} />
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
            {reopen && <div className="page-lg:hidden">{reopen}</div>}
          </div>
        </div>
      </>
    ),
    bar: !event.cancelled,
  };
}

/**
 * The event's minutes as the page shows them, and what linking them needs for
 * whoever may; null when neither. Minutes that fail to load leave the rest of
 * the page working.
 */
async function minutesOf(
  db: ReturnType<typeof getDb>,
  access: Access,
  event: EventDetail,
  timeZone: string,
): Promise<
  | { shown: MinutesShown | null; linking: MinutesLinking | null }
  | "failed"
  | null
> {
  if (!(await isOn(db, "minutes", access))) return null;
  try {
    const minutes = await getEventMinutes(db, access, event.id);
    const linking = canLinkMinutes(access, event)
      ? {
          eventId: event.id,
          accounts: await positionAccountsOf(db, access.positionIds),
          picker: pickerSetup(),
        }
      : null;
    if (!minutes) return { shown: null, linking };
    const { linkedById, modifiedAt } = minutes;
    const linker = linkedById
      ? (await loadMemberNames(db, [linkedById])).get(linkedById)
      : null;
    const at = (pattern: string) =>
      formatChapterTime(modifiedAt!, timeZone, pattern);
    return {
      shown: {
        url: minutes.url,
        name: minutes.name,
        unavailable: minutes.unavailable,
        linkedBy: linker?.name ?? null,
        updated: modifiedAt && {
          full: at("EEE, MMM d 'at' h:mm a"),
          short: at("MMM d"),
        },
      },
      linking,
    };
  } catch (error) {
    createErrorClient(process.env).captureException(error);
    return "failed";
  }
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
 * start), where they stand and what joining offers.
 */
async function waitingList(
  db: ReturnType<typeof getDb>,
  event: EventDetail,
  list: WaitlistEntry[],
  { waiting, roomNow: room }: MemberStanding,
  at: Date,
  when: (d: Date) => string,
): Promise<{
  count: number;
  heldUntil: string | null;
  view: WaitlistView | null;
}> {
  const settings = await getWaitlistSettings(db);
  const open =
    !event.cancelled && !event.closedAt && at < waitlistClosesAt(event);
  if (!open) return { count: list.length, heldUntil: null, view: null };
  const heldUntil = waiting?.kind === "held" ? when(waiting.until) : null;
  return {
    count: list.length,
    heldUntil,
    view: {
      standing: heldUntil
        ? {
            kind: "held",
            acceptBy: `Accept by ${heldUntil}, or it goes to the next person.`,
          }
        : waiting?.kind === "waiting"
          ? {
              kind: "waiting",
              place: waiting.place,
              room,
              how: room
                ? ROOM_NOW
                : closesSoon(event, at)
                  ? "You get the next spot automatically."
                  : list[waiting.place - 1]?.askFirst && settings.askFirst
                    ? "You're asked first when a spot opens."
                    : "You get the next spot automatically.",
            }
          : { kind: "none", nextPlace: list.length + 1 },
      askFirstHint: askFirstHint(settings),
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
      ? (await loadNamesOrFormer(db, [standing.driverId])).get(
          standing.driverId,
        )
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
  under,
  locks,
  repeats,
  carpools,
  guests,
  waiting,
  heldUntil,
  inLine,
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
  /** Where the member stands on the waiting list, while they're on it. */
  inLine: { place: number; room: boolean; how: string } | null;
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
  /** The small line under where they stand, in place of the window. */
  under: string | null;
  locks: (at: Date) => string;
}) {
  const count = event.spotsTaken;
  const spots =
    (event.attendanceLimit === null
      ? `${count} signed up`
      : `${count} of ${event.attendanceLimit} signed up`) +
    (waiting > 0 ? ` · ${waiting} waiting` : "");
  const notOpen = window.state === "not-open";
  const when2 =
    under ??
    (window.state === "locked"
      ? "Sign-ups are locked"
      : notOpen
        ? // A held spot can be accepted all the same, so nothing says otherwise.
          heldUntil
          ? null
          : opens
        : event.signUpsLockAt && `Sign-ups lock ${locks(event.signUpsLockAt)}`);
  return (
    <ul className="flex flex-col gap-3 rounded-md border border-border-default p-4 page-lg:order-2">
      <Fact icon={<CalendarDays aria-hidden className="size-4" />}>{when}</Fact>
      {repeats && <RepeatFact repeats={repeats} />}
      {linked && linked.total > 1 && (
        <LinkedEventsFact eventId={event.id} set={linked} />
      )}
      <LocationFacts locations={event.locations} />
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
        {inLine && (
          // On desktop the action box says it.
          <span
            className={cn("block text-fg-muted page-lg:hidden", TYPE.small)}
          >
            {inLine.room ? (
              <>
                {/* The phone's bar has no room for it beside two buttons. */}
                <span className="page-md:hidden">
                  {`You're ${ordinal(inLine.place)} in line. `}
                </span>
                {inLine.how}
                {when2 && ` ${when2}.`}
              </>
            ) : (
              <>
                {when2 && `${when2}. `}
                {inLine.how}
              </>
            )}
          </span>
        )}
        {when2 && !(notOpen && inLine) && (
          <span
            className={cn(
              "block text-fg-muted",
              TYPE.small,
              inLine && "max-page-lg:hidden",
              // On desktop the action box says it.
              under && "page-lg:hidden",
            )}
          >
            {when2}
          </span>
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
      {calendar && <CalendarFact calendar={calendar} inGoogle={inGoogle} />}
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
    <li className="flex flex-wrap items-start gap-3 border-border-muted px-4 py-3 not-first:border-t">
      {guest.email ? (
        <SquareAvatar icon={Mail} size={32} />
      ) : (
        <MemberAvatar initials={guestInitials(guest.name)} size={32} />
      )}
      <div className="min-w-20 flex-1 self-center">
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
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {addable && (
              <span className="hidden page-md:contents">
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
            No sign-ups.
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
              className="flex flex-wrap items-start gap-3 border-border-muted px-4 py-3 not-first:border-t"
            >
              <MemberAvatar
                initials={name.initials}
                size={32}
                photoUrl={photos.get(s.memberId)}
              />
              <div className="min-w-20 flex-1 self-center">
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
          <li className="border-t border-border-muted px-4 py-3 page-md:hidden">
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
