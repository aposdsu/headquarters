import { and, asc, eq, isNull } from "drizzle-orm";
import { getCheckInSettings } from "@/server/check-in";
import { formatDuration } from "@/lib/duration";
import { addDays, repeatWords } from "@/lib/repeat";
import { timeZoneSummary } from "@/lib/time-zones";
import { DEFAULT_CHECK_IN_OPENS } from "@/lib/check-in-times";
import { DEFAULT_EVENT_REMINDER } from "@/lib/event-reminder";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import type { Database } from "@/server/db";
import {
  eventSignUps,
  events,
  requirements as requirementTable,
  requirementTerms,
  terms,
} from "@/server/db/schema";
import { listAccountTypes } from "@/server/account-types";
import { sameAudience } from "@/server/actions/events";
import {
  descriptionForReading,
  requirementsById,
  type EventDetail,
} from "@/server/events";
import { isOn } from "@/server/features/check";
import { listGroups, pickerMembers } from "@/server/groups";
import { getLinkedSet, linkChoices } from "@/server/linked-events";
import { loadMemberNames } from "@/server/members/name";
import { chatChoice } from "@/server/messages/event-chats";
import { weekRange } from "@/server/free-time";
import {
  calendarsToEdit,
  eventsWithCalendar,
  googleCalendarsOn,
  listCalendars,
  loadCalendarAudiences,
  whoCanSeeCalendar,
} from "@/server/calendars";
import { can, editsACalendar, type Access } from "@/server/permissions/check";
import {
  canSeeCalendar,
  heldThroughBreaks,
  loadReach,
} from "@/server/audience";
import { profileViewer } from "@/server/profile-fields";
import { listRequirements } from "@/server/requirements";
import { getUploadSettings } from "@/server/storage/files";
import { getTerm, termForToday } from "@/server/terms";
import {
  audienceWords,
  NOBODY_CHOSEN,
} from "../settings/chapter/calendars/who-can-see";
import type {
  AudienceChoice,
  CalendarChoice,
  EventValues,
  When,
} from "./event-form";

// What the event form needs from the server: the choices it offers, and its
// starting values, a new event's defaults or a saved event's fields.

const DAY = 24 * 60 * 60 * 1000;

export async function loadFormData(
  db: Database,
  access: Access,
  event: EventDetail | null,
) {
  const thisTerm = await termForToday(db);
  // Everyone signed up on this date, or on any date of its series, with the
  // dates they're on: a change to a series reaches all of them.
  const datesOf = new Map<string, number[]>();
  if (event?.seriesId) {
    const rows = await db
      .select({ memberId: eventSignUps.memberId, at: events.startsAt })
      .from(eventSignUps)
      .innerJoin(events, eq(events.id, eventSignUps.eventId))
      .where(
        and(
          eq(events.seriesId, event.seriesId),
          isNull(eventSignUps.cancelledAt),
        ),
      );
    for (const r of rows) {
      datesOf.set(r.memberId, [
        ...(datesOf.get(r.memberId) ?? []),
        r.at.getTime(),
      ]);
    }
  } else {
    for (const id of event?.signedUpIds ?? []) {
      datesOf.set(id, [event!.starts.getTime()]);
    }
  }
  const [
    { timeZone },
    current,
    people,
    uploadSettings,
    types,
    groupRows,
    reach,
    signUpNames,
    term,
    checkIn,
    carpools,
    guests,
    reading,
  ] = await Promise.all([
    getChapterSettings(db),
    listRequirements(db),
    profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
    getUploadSettings(db),
    listAccountTypes(db),
    listGroups(db, null),
    heldThroughBreaks(db).then((now) => loadReach(db, ...now)),
    loadMemberNames(db, [...datesOf.keys()]),
    thisTerm ? getTerm(db, thisTerm.id) : undefined,
    isOn(db, "check-in", access),
    isOn(db, "carpools", access),
    isOn(db, "guests", access),
    isOn(db, "calendar-reading", access),
  ]);
  const count = (key: string) => reach.members.get(key)?.size ?? 0;
  const members = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;
  // What "Only some people" offers, with how many each covers today.
  const audienceChoices: AudienceChoice[] = [
    ...types.map((t) => ({
      kind: "account-type" as const,
      id: t.id,
      name: t.name,
      initials: "",
      detail: members(count(`account-type:${t.id}`)),
    })),
    ...groupRows.map((g) => ({
      kind: "group" as const,
      id: g.id,
      name: g.name,
      initials: "",
      detail: members(count(`group:${g.id}`)),
    })),
    ...groupRows.flatMap((g) =>
      g.positions.map((p) => ({
        kind: "position" as const,
        id: p.id,
        name: p.name,
        initials: "",
        detail: `${g.name} · ${members(count(`position:${p.id}`))}`,
      })),
    ),
  ];
  // Who's on the list now, with what reaches them, so the form can say who
  // a narrower audience leaves out before it saves.
  const keysOf = new Map<string, string[]>();
  for (const [key, ids] of reach.members) {
    for (const id of ids) keysOf.set(id, [...(keysOf.get(id) ?? []), key]);
  }
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const signedUp = [...datesOf.keys()].flatMap((id) => {
    const name = signUpNames.get(id);
    if (!name) return [];
    const keys = keysOf.get(id) ?? [];
    const type = keys.find((k) => k.startsWith("account-type:"));
    return [
      {
        id,
        name: name.name,
        initials: name.initials,
        accountType: type ? (typeName.get(type.split(":")[1]!) ?? "") : "",
        keys,
        dates: datesOf.get(id) ?? [],
      },
    ];
  });
  const when = (at: Date): When => {
    const [date, h, m] = formatChapterTime(
      at,
      timeZone,
      "yyyy-MM-dd H m",
    ).split(" ");
    return { date: date!, time: Number(h) * 60 + Number(m) };
  };
  const today = chapterToday(timeZone);

  // A saved event's requirements stay choosable even when they're no longer
  // set for the current term.
  const requirements = current.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
  }));
  const known = new Set(requirements.map((r) => r.id));
  const usedIds = event
    ? [...event.attendCredit, ...event.driverCredit].map((c) => c.requirementId)
    : [];
  const used = await requirementsById(
    db,
    usedIds.filter((id) => !known.has(id)),
  );
  requirements.push(
    ...[...used.values()].map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
    })),
  );
  const kinds = new Map(requirements.map((r) => [r.id, r.kind]));

  // The calendars it can go on: the ones the member can edit, when editing
  // the one it's on, and, for someone who may suggest events, the others they
  // can see, whose editors approve it.
  const summaries = await listCalendars(db);
  const seenBy = await audienceWords(
    db,
    summaries.filter((c) => !c.requirementId),
  );
  const editable = new Set(
    (await calendarsToEdit(db, access)).map((c) => c.id),
  );
  const suggests =
    can(access, "suggest-events") && (!event || event.suggestion !== null);
  const calendars: CalendarChoice[] = summaries
    .filter(
      (c) =>
        !c.subscribed &&
        (editable.has(c.id) ||
          c.id === event?.calendarId ||
          (suggests && canSeeCalendar(access, c))),
    )
    .map((c) => {
      const who = c.audience === "everyone" ? null : seenBy(c);
      return {
        id: c.id,
        name: c.name,
        color: c.color,
        requirementId: c.requirementId,
        // Read as "Only … can see it."
        seenBy:
          who === "Executive board"
            ? "the executive board"
            : who === NOBODY_CHOSEN
              ? "people with Manage calendars"
              : who,
        approved: !editable.has(c.id),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const firstChapterCalendar = calendars.find((c) => !c.requirementId)?.id;
  const startsOn = calendars.some((c) => c.requirementId)
    ? "main"
    : (firstChapterCalendar ?? "main");
  const chairCredit = await chairCreditChoices(db);
  const chairKinds = new Map(
    (chairCredit?.requirements ?? []).map((r) => [r.id, r.kind]),
  );

  let initial: EventValues;
  if (event) {
    const credit = (rows: EventDetail["attendCredit"]) =>
      rows.map((c) => ({
        requirementId: c.requirementId,
        credit:
          kinds.get(c.requirementId) === "hours"
            ? formatDuration(c.amount)
            : String(c.amount),
      }));
    // An all-day event ends at midnight after its last date.
    const end = when(new Date(event.ends.getTime() - (event.allDay ? DAY : 0)));
    initial = {
      title: event.title,
      start: when(event.starts),
      end,
      allDay: event.allDay,
      locations: event.locations.map((l) => ({
        text: l.text,
        note: l.note ?? "",
      })),
      description: await descriptionForReading(db, event),
      attendCredit: credit(event.attendCredit),
      driverCredit: credit(event.driverCredit),
      organiserId: event.organiserId ?? access.memberId,
      chairIds: event.chairIds,
      // Grouped by chair, in the chairs' order.
      chairCredits: [...event.chairCredits]
        .sort(
          (a, b) =>
            event.chairIds.indexOf(a.memberId) -
            event.chairIds.indexOf(b.memberId),
        )
        .map((c) => ({
          memberId: c.memberId,
          requirementId: c.requirementId,
          credit:
            chairKinds.get(c.requirementId) === "hours"
              ? formatDuration(c.amount)
              : String(c.amount),
        })),
      volunteerChairs: event.volunteerChairs,
      attendanceLimit: event.attendanceLimit,
      signUpsOpen: event.signUpsOpenAt && when(event.signUpsOpenAt),
      signUpsLock: event.signUpsLockAt && when(event.signUpsLockAt),
      calendar: event.pickedCalendarId ?? "main",
      whoCanSee: event.whoCanSee,
      whoCanSignUp: event.whoCanSignUp,
      checkInOpens: event.checkInOpens,
      checkInCloses: event.checkInCloses,
      reminder: event.reminder,
      offersTypedCode: event.offersTypedCode,
    };
  } else {
    // Today, from the next whole hour, for an hour; sign-ups lock the day
    // before at 5:00 PM, or at the start when that has already passed.
    const at = now();
    const hour = new Date(
      Math.floor(at.getTime() / 3_600_000) * 3_600_000 + 3_600_000,
    );
    const start = when(hour);
    const end = when(new Date(hour.getTime() + 3_600_000));
    const dayBefore = new Date(
      new Date(`${start.date}T12:00:00Z`).getTime() - DAY,
    )
      .toISOString()
      .slice(0, 10);
    const lockAtFive = { date: dayBefore, time: 17 * 60 };
    const lockPassed =
      `${dayBefore}T17:00` <=
      formatChapterTime(at, timeZone, "yyyy-MM-dd'T'HH:mm");
    initial = {
      title: "",
      start,
      end,
      allDay: false,
      locations: [],
      description: "",
      attendCredit: [{ requirementId: "", credit: "" }],
      driverCredit: [],
      organiserId: access.memberId,
      chairIds: [],
      chairCredits: [],
      volunteerChairs: null,
      attendanceLimit: null,
      signUpsOpen: null,
      signUpsLock: lockPassed ? start : lockAtFive,
      calendar: startsOn,
      whoCanSee: "everyone",
      whoCanSignUp: "everyone-who-can-see",
      checkInOpens: DEFAULT_CHECK_IN_OPENS,
      checkInCloses: null,
      reminder: DEFAULT_EVENT_REMINDER,
      offersTypedCode: null,
    };
  }

  // A new series starts out ending on the last day of the term.
  const defaultEnds = term?.endsOn ?? addDays(today, 56);
  const series =
    event && event.repeat !== "none"
      ? {
          words: repeatWords(
            event.repeat,
            formatChapterTime(event.starts, timeZone, "yyyy-MM-dd"),
          ),
          changedAlone: event.changedAlone,
          startsAt: event.starts.getTime(),
        }
      : null;

  // The Find a time tab: the map reads from this week to the last week HQ
  // keeps busy times for, for people who can edit a calendar.
  const { firstWeek, lastWeek } = await weekRange(db);
  const findTime =
    reading && editsACalendar(access) ? { firstWeek, lastWeek } : null;

  // Linking needs the event saved first, so only the edit form has it; a
  // cancelled event is no longer a part of anything, and a suggested one isn't
  // yet.
  const linked =
    event &&
    !event.cancelled &&
    !event.suggestion &&
    (await isOn(db, "linked-events", access))
      ? {
          here: {
            id: event.id,
            title: event.title,
            date: formatChapterTime(event.starts, timeZone, "EEE, MMM d"),
            at: event.starts.getTime(),
          },
          set: await getLinkedSet(db, event.id, access),
          choices: await linkChoices(db, access, event.id),
        }
      : null;

  return {
    chat: (await isOn(db, "messages", access))
      ? await chatChoice(db, event)
      : null,
    initial,
    defaultEnds,
    findTime,
    series,
    chairsCanEdit: access.chairsCanEdit,
    requirements,
    calendars,
    inGoogle: (await googleCalendarsOn(db))
      ? {
          keptOffPublic:
            event !== null &&
            (event.keepOffPublic || event.calendarWhoCanSee !== "everyone"),
          dates: event?.seriesId
            ? await hiddenDates(db, event, event.seriesId)
            : [],
        }
      : null,
    people,
    covers: people.length,
    audienceChoices,
    reach: {
      members: Object.fromEntries(
        [...reach.members].map(([k, ids]) => [k, [...ids]]),
      ),
      groupOf: Object.fromEntries(reach.groupOf),
      buildsOn: Object.fromEntries(reach.buildsOn),
    },
    signedUp,
    today,
    timeZone,
    timeZoneLabel: timeZoneSummary(timeZone),
    uploadSettings,
    checkIn,
    carpools,
    guests,
    linked,
    // What the reminder's line is worked out from: now, and when the event
    // was made (now, for a new one).
    reminderClock: {
      now: now().getTime(),
      madeAt: (event?.createdAt ?? now()).getTime(),
    },
    typedCodeAllowed: (await getCheckInSettings(db)).typed,
    chairCredit,
  };
}

/**
 * The dates of a series people outside the chapter can't see now, with whether
 * each would show to them once this one does. A date with an audience or a
 * calendar of its own keeps it when this one opens to more people.
 */
async function hiddenDates(db: Database, event: EventDetail, seriesId: string) {
  const audiences = await loadCalendarAudiences(db);
  const on = new Map(
    (await eventsWithCalendar(db).where(eq(events.seriesId, seriesId))).map(
      (e) => [e.eventId, e.calendarId],
    ),
  );
  const dates = await db
    .select({
      id: events.id,
      startsAt: events.startsAt,
      keepOffPublic: events.keepOffPublic,
      calendarId: events.calendarId,
      whoCanSee: events.whoCanSee,
      whoCanSignUp: events.whoCanSignUp,
    })
    .from(events)
    .where(
      and(
        eq(events.seriesId, seriesId),
        isNull(events.cancelledAt),
        isNull(events.suggestionState),
      ),
    );
  return dates.flatMap((d) => {
    const limited =
      whoCanSeeCalendar(audiences, on.get(d.id) ?? null) !== "everyone";
    if (!d.keepOffPublic && !limited) return [];
    return {
      at: d.startsAt.getTime(),
      showsWithThis:
        (d.whoCanSee === null && !limited) ||
        (d.calendarId === event.pickedCalendarId &&
          sameAudience(d.whoCanSee, event.whoCanSee) &&
          sameAudience(d.whoCanSignUp, event.whoCanSignUp)),
    };
  });
}

/**
 * While the chapter gives chair credit: every requirement, and each term with
 * the requirements set for it, so the form can say which ones the event's
 * date can take as it moves. Null while it's off: the form shows none.
 */
async function chairCreditChoices(db: Database) {
  if (!(await getChapterSettings(db)).chairCredit) return null;
  const [all, termRows, setFor] = await Promise.all([
    db
      .select({
        id: requirementTable.id,
        name: requirementTable.name,
        kind: requirementTable.kind,
      })
      .from(requirementTable)
      .orderBy(asc(requirementTable.createdAt), asc(requirementTable.id)),
    db
      .select({
        id: terms.id,
        name: terms.name,
        startsOn: terms.startsOn,
        endsOn: terms.endsOn,
        current: terms.isCurrent,
      })
      .from(terms),
    db
      .select({
        termId: requirementTerms.termId,
        requirementId: requirementTerms.requirementId,
      })
      .from(requirementTerms),
  ]);
  return {
    requirements: all,
    terms: termRows.map(({ id, ...term }) => ({
      ...term,
      requirementIds: setFor
        .filter((r) => r.termId === id)
        .map((r) => r.requirementId),
    })),
  };
}
