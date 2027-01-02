import { inArray } from "drizzle-orm";
import type { Area, Line, Try } from "../line.ts";
import type { World } from "../world.ts";

// Events: most of them are for whoever runs or may edit that one event, so each
// is also tried on the second event by whoever runs the first.

type Which = keyof World["events"];
const on =
  (which: Which, more: object = {}) =>
  (w: World) => ({ eventId: w.events[which], ...more });
const onId =
  (which: Which, more: object = {}) =>
  (w: World) => ({ id: w.events[which], ...more });

/** The chapter lets an event's organiser and chairs change it. */
const chairsMayEdit = (w: World) =>
  w.db
    .insert(w.tables.chapterSettings)
    .values({ name: "chairsCanEditEvents", value: "true" });

const SEES = "whoever can see the event";
const JOINS = "whoever the event lets sign up";
const RUNS = "the event's organiser and chairs, and Close events";
const EDITS =
  "whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them";
const RUNS_OR_EDITS =
  "the event's organiser and chairs, its calendar's editors, and Edit all calendars";

const runs = (
  which: "coming" | "past",
  more: object = {},
  rest: Partial<Line> = {},
): Line => {
  const other = which === "coming" ? "otherComing" : "otherPast";
  return {
    who: RUNS,
    input: on(which, more),
    allowed: ["organiser", "chair", "only:close-events", "admin"],
    refused: [
      "plain",
      "goer",
      "editor",
      "all-but:close-events",
      { as: "organiser", input: on(other, more) },
      { as: "chair", input: on(other, more) },
    ],
    ...rest,
  };
};

const edits = (
  input: (which: Which) => (w: World) => unknown,
  rest: Partial<Line> = {},
): Line => ({
  who: EDITS,
  input: input("coming"),
  allowed: [
    "editor",
    "only:edit-all-calendars",
    "admin",
    { as: "organiser", given: chairsMayEdit },
    { as: "chair", given: chairsMayEdit },
  ],
  refused: [
    "plain",
    "goer",
    "organiser",
    "chair",
    "otherEditor",
    "all-but:edit-all-calendars",
    { as: "editor", input: input("otherComing") },
    { as: "chair", given: chairsMayEdit, input: input("otherComing") },
  ],
  ...rest,
});

const runsOrEdits = (
  input: (which: Which) => (w: World) => unknown,
  rest: Partial<Line> = {},
): Line => ({
  who: RUNS_OR_EDITS,
  input: input("coming"),
  allowed: ["organiser", "chair", "editor", "only:edit-all-calendars", "admin"],
  refused: [
    "plain",
    "goer",
    "otherEditor",
    "all-but:edit-all-calendars",
    { as: "organiser", input: input("otherComing") },
    { as: "chair", input: input("otherComing") },
    { as: "editor", input: input("otherComing") },
  ],
  ...rest,
});

/** For one only the first group can see, and one everyone can. */
const seesOrNot = (input: (which: Which) => (w: World) => unknown) => ({
  input: input("forGroup"),
  allowed: ["inGroup", { as: "plain", input: input("coming") }] as Try[],
  refused: ["plain", "inOtherGroup"] as Try[],
});

/** A second list, with a spot held on it for the member. */
const spotHeld = async (w: World) => {
  await w.db
    .update(w.tables.events)
    .set({ attendanceLimit: 2 })
    .where(w.is(w.tables.events.id, w.events.coming));
  await w.db.insert(w.tables.eventWaitlist).values({
    eventId: w.events.coming,
    memberId: w.people.other,
    offeredAt: w.hours(-1),
    holdUntil: w.hours(1),
  });
};
const waiting = (w: World) =>
  w.db.insert(w.tables.eventWaitlist).values({
    eventId: w.events.forGroup,
    memberId: w.people.inGroup,
  });
const full = (w: World) =>
  w.db
    .update(w.tables.events)
    .set({ attendanceLimit: 1 })
    .where(w.is(w.tables.events.id, w.events.forGroup))
    .then(() =>
      w.db.insert(w.tables.eventSignUps).values({
        eventId: w.events.forGroup,
        memberId: w.people.otherOrganiser,
      }),
    );

const guest = "10000000-0000-4000-8000-000000000001";
const otherGuest = "10000000-0000-4000-8000-000000000002";
const guests = (w: World) =>
  w.db.insert(w.tables.eventGuests).values([
    { id: guest, eventId: w.events.coming, name: "Guest" },
    { id: otherGuest, eventId: w.events.otherComing, name: "Guest" },
  ]);
const guestOf = (more: object) => (which: Which) => () => ({
  guestId: which === "coming" ? guest : otherGuest,
  ...more,
});

const upload = "10000000-0000-4000-8000-000000000003";
const uploadedBy =
  (kind: string, which: Which, person: "organiser" | "goer") => (w: World) =>
    w.db.insert(w.tables.storedFiles).values({
      id: upload,
      key: `${kind}/made-up`,
      bucket: "hq-test-private",
      kind,
      size: 1,
      contentType: "image/webp",
      uploadedBy: w.people[person],
      confirmedAt: w.hours(-1),
      belongsToType: "event",
      belongsToId: w.events[which],
    });

const file = "10000000-0000-4000-8000-000000000004";
const series = "50000000-0000-4000-8000-000000000001";
const otherFile = "10000000-0000-4000-8000-000000000005";
const files = (w: World) =>
  w.db.insert(w.tables.eventFiles).values([
    {
      id: file,
      eventId: w.events.coming,
      url: "https://example.test/a",
      name: "A link",
    },
    {
      id: otherFile,
      eventId: w.events.otherComing,
      url: "https://example.test/b",
      name: "A link",
    },
  ]);

const minutes = (w: World) =>
  w.db.insert(w.tables.eventMinutes).values(
    [w.events.coming, w.events.otherComing].map((eventId) => ({
      eventId,
      driveFileId: "made-up",
      url: "https://docs.google.com/document/d/made-up",
      name: "Minutes",
    })),
  );
const pickedMinutes = {
  url: "https://example.test/",
  accessToken: "made-up-token",
};
const linksMinutes = (more: object, rest: Partial<Line> = {}): Line => ({
  ...runsOrEdits((which) => on(which, more)),
  who: `${RUNS_OR_EDITS}, and Manage shared files, for an event they can see`,
  allowed: [
    "organiser",
    "chair",
    "editor",
    "only:edit-all-calendars",
    "only:manage-shared-files",
  ],
  refused: [
    "plain",
    "goer",
    "otherEditor",
    { as: "chair", input: on("otherComing", more) },
    { as: "only:manage-shared-files", input: on("forGroup", more) },
  ],
  ...rest,
});

const suggested = (w: World) =>
  w.db
    .update(w.tables.events)
    .set({ suggestedByMemberId: w.people.other, suggestionState: "waiting" })
    .where(
      w.isOneOf(w.tables.events.id, [w.events.coming, w.events.otherComing]),
    );
const decides = (more: object = {}): Line => ({
  who: "the calendar's editors, and Edit all calendars",
  given: suggested,
  input: on("coming", more),
  allowed: ["editor", "only:edit-all-calendars", "admin"],
  refused: [
    "plain",
    // Whoever suggested it, and whoever would run it.
    "other",
    "organiser",
    "chair",
    "otherEditor",
    "all-but:edit-all-calendars",
    { as: "editor", input: on("otherComing", more) },
  ],
});

const closed = async (w: World) => {
  await w.db
    .update(w.tables.events)
    .set({ closedAt: w.hours(-1), closedByMemberId: w.people.chair })
    .where(w.isOneOf(w.tables.events.id, [w.events.past, w.events.otherPast]));
};

/** A link HQ has read already, so nothing is asked of its site. */
const keptLink = (w: World) =>
  w.db.insert(w.tables.linkPreviews).values({
    url: "https://example.test/",
    preview: { title: "A page" } as never,
  });

const event = (w: World) => ({
  title: "New event",
  starts: "2027-03-10T10:00",
  ends: "2027-03-10T12:00",
  attendCredit: [{ requirementId: w.requirement, credit: "1" }],
});

const car = (w: World) =>
  w.db.insert(w.tables.eventCars).values({
    eventId: w.events.coming,
    driverId: w.people.goer,
    seats: 2,
  });
const signedUp = (person: "other") => (w: World) =>
  w.db
    .insert(w.tables.eventSignUps)
    .values({ eventId: w.events.coming, memberId: w.people[person] });

const shares: Line = {
  who: "only a calendar they can see",
  input: (w) => ({ calendarId: w.calendar, email: "someone@example.test" }),
  given: (w) =>
    w.db
      .update(w.tables.calendars)
      .set({ googleCalendarId: "made-up@group.calendar.google.com" })
      .where(w.is(w.tables.calendars.id, w.calendar)),
  allowed: ["only:share-calendars", "admin"],
  refused: [
    {
      as: "only:share-calendars",
      given: (w) =>
        w.db
          .insert(w.tables.calendarAudiences)
          .values({ calendarId: w.calendar, groupId: w.group }),
    },
  ],
};

export default {
  // ---- Making and changing an event ----
  "events.createEvent": {
    who: "the calendar's editors and Edit all calendars; whoever can suggest on the calendar too, if they can see it, waiting for approval",
    input: (w) => ({ ...event(w), calendarId: w.calendar }),
    allowed: ["editor", "only:edit-all-calendars", "suggester", "admin"],
    refused: [
      "plain",
      "otherEditor",
      {
        as: "editor",
        input: (w) => ({ ...event(w), calendarId: w.otherCalendar }),
      },
      // On a calendar that's only for the first group.
      {
        as: "suggester",
        given: (w) =>
          w.db
            .insert(w.tables.calendarAudiences)
            .values({ calendarId: w.calendar, groupId: w.group }),
      },
    ],
  },
  "events.changeEvent": edits(
    (which) => (w) => ({ id: w.events[which], ...event(w) }),
    {
      call: async (w, asker, input) =>
        (await import("@/server/actions/events.ts")).updateEvent(
          w.db,
          asker,
          input,
        ),
    },
  ),
  // Someone is on each event, so cancelling needs a reason, and deleting one
  // that isn't cancelled is refused, whoever asks.
  "events.cancelEvent": edits((which) =>
    onId(which, { message: "Called off" }),
  ),
  "events.deleteEvent": edits((which) => onId(which), {
    given: (w) =>
      w.db
        .update(w.tables.events)
        .set({ cancelledAt: new Date() })
        .where(
          inArray(w.tables.events.id, [w.events.coming, w.events.otherComing]),
        ),
  }),
  "events.describeEventCancel": edits((which) => onId(which)),
  "events.describeEventDelete": edits((which) => onId(which)),
  "events.linkEvents": edits((which) => (w) => ({
    name: "A set",
    eventIds:
      which === "coming"
        ? [w.events.coming, w.events.past]
        : [w.events.coming, w.events.otherComing],
  })),
  "events.unlinkEvent": edits(
    (which) => (w) => ({ eventId: w.events[which] }),
    {
      given: async (w) => {
        for (const eventId of [w.events.coming, w.events.otherComing]) {
          const [link] = await w.db
            .insert(w.tables.eventLinks)
            .values({ name: "A set" })
            .returning();
          await w.db
            .update(w.tables.events)
            .set({ linkId: link!.id })
            .where(w.is(w.tables.events.id, eventId));
        }
      },
    },
  ),
  "event-suggestions.approveSuggestion": decides(),
  "event-suggestions.declineSuggestion": decides({ reason: "No" }),

  // ---- Signing up ----
  "events.volunteerToChair": {
    who: JOINS,
    ...seesOrNot((which) => onId(which)),
  },
  "events.signUpForEvent": { who: JOINS, ...seesOrNot((which) => onId(which)) },
  "events.cancelEventSignUp": {
    who: `the member themself, from an event they can see`,
    ...seesOrNot((which) => onId(which)),
  },
  "events.saveSignUpNote": {
    who: "the member themself, once signed up",
    input: onId("coming", { note: "Hello", noteForEveryone: false }),
    allowed: ["goer"],
    refused: [
      "plain",
      {
        as: "goer",
        input: onId("forGroup", { note: "Hello", noteForEveryone: false }),
      },
    ],
    saysYes: (answer) => (answer as { ok: boolean }).ok,
  },
  "events.submitAttendance": {
    who: "the member themself, on the event's list",
    input: onId("past", { summary: "Cleaned up" }),
    allowed: ["goer"],
    refused: [
      "plain",
      { as: "goer", input: onId("otherPast", { summary: "Cleaned up" }) },
    ],
  },
  "waitlist.joinWaitlist": {
    who: JOINS,
    given: full,
    input: on("forGroup"),
    allowed: ["inGroup"],
    refused: ["plain", "inOtherGroup"],
  },
  "waitlist.leaveWaitlist": {
    who: "the member themself, from a list they're on or an event they can see",
    given: waiting,
    input: on("forGroup"),
    allowed: ["inGroup"],
    refused: ["plain"],
  },
  "waitlist.acceptSpot": {
    who: "the member the spot is held for",
    given: spotHeld,
    input: on("coming"),
    allowed: ["other"],
    // Told there's no spot for them; the event itself they can see.
    refused: ["plain"],
    saysYes: (answer) => (answer as { ok: boolean }).ok,
  },
  "waitlist.declineSpot": {
    who: "the member the spot is held for",
    given: spotHeld,
    input: on("coming"),
    allowed: ["other"],
    refused: ["plain"],
    saysYes: (answer) => (answer as { ok: boolean }).ok,
  },
  "waitlist.addToEventList": edits((which) => (w) => ({
    eventId: w.events[which],
    memberIds: [w.people.other],
  })),
  "waitlist.removeFromEventList": edits((which) => (w) => ({
    eventId: w.events[which],
    memberId: w.people.goer,
  })),

  // ---- Guests and files ----
  "guests.addGuest": runsOrEdits((which) => on(which, { name: "Guest" })),
  "guests.removeGuest": runsOrEdits(guestOf({}), { given: guests }),
  "guests.setGuestAnswer": runsOrEdits(guestOf({ answer: "yes" }), {
    given: guests,
  }),
  "guest-answers.findEvent": {
    who: SEES,
    ...seesOrNot((which) => on(which)),
    call: async (w, asker, input) =>
      (await import("@/server/actions/guest-answers.ts")).refreshGuestAnswers(
        w.db,
        asker,
        input,
      ),
  },
  "guest-answers.save": {
    who: SEES,
    ...seesOrNot((which) => on(which)),
    call: async (w, asker, input) =>
      (await import("@/server/actions/guest-answers.ts")).refreshGuestAnswers(
        w.db,
        asker,
        input,
      ),
  },
  "event-files.addEventFiles": runsOrEdits(
    (which) =>
      on(which, { files: [{ type: "upload", fileId: upload, name: "A" }] }),
    { stopsLater: true },
  ),
  "event-files.removeEventFile": runsOrEdits(
    (which) => (w) => ({
      eventId: w.events[which],
      id: which === "coming" ? file : otherFile,
    }),
    { given: files },
  ),
  "event-files.discardEventUpload": {
    who: "the member who uploaded it",
    given: uploadedBy("event-file", "coming", "organiser"),
    input: () => ({ fileId: upload }),
    allowed: ["organiser"],
    refused: ["chair", "editor", "admin"],
  },
  "GET /events/[id]/files/[fileId]": {
    who: SEES,
    given: async (w) => {
      await uploadedBy("event-file", "forGroup", "organiser")(w);
      await w.db.insert(w.tables.eventFiles).values({
        id: file,
        eventId: w.events.forGroup,
        storedFileId: upload,
        name: "A file",
      });
    },
    input: (w) => ({ params: { id: w.events.forGroup, fileId: file } }),
    allowed: ["inGroup", "otherOrganiser"],
    refused: [
      "plain",
      "inOtherGroup",
      // The file, asked for through an event they can see.
      {
        as: "plain",
        input: (w) => ({ params: { id: w.events.coming, fileId: file } }),
      },
    ],
  },
  "GET /events/[id]/calendar.ics": {
    who: SEES,
    input: (w) => ({ params: { id: w.events.forGroup } }),
    allowed: ["inGroup"],
    refused: ["plain", "inOtherGroup"],
    saysYes: (answer) => (answer as Response).status === 200,
  },
  "GET /events/series/[id]": {
    who: "whoever has Messages and can see one of its dates",
    given: async (w) => {
      await w.db.insert(w.tables.eventSeries).values({
        id: series,
        repeat: { every: 1, unit: "week", ends: { after: 2 } },
      });
      await w.db
        .update(w.tables.events)
        .set({ seriesId: series })
        .where(w.is(w.tables.events.id, w.events.forGroup));
    },
    input: () => ({ params: { id: series } }),
    allowed: ["inGroup"],
    refused: [
      "plain",
      "inOtherGroup",
      {
        as: "inGroup",
        given: (w) =>
          w.db
            .insert(w.tables.featureSwitches)
            .values({ name: "messages", state: "off" }),
      },
    ],
    // It leads to the date, or to the calendar with none to show.
    saysYes: (answer) =>
      (answer as Response).headers.get("Location") !== "/events",
  },
  "/events/actions.freeTime": {
    who: "whoever edits a calendar, and Edit all calendars",
    input: (w) => ({
      memberIds: [w.people.plain],
      accountTypeIds: [],
      groupIds: [],
      positionIds: [],
      from: "2027-03-08",
      week: "2027-03-08",
      to: "2027-03-14",
    }),
    allowed: ["editor", "only:edit-all-calendars", "admin"],
    refused: ["plain", "goer"],
  },
  "/events/actions.linkPreview": {
    who: "everyone",
    given: keptLink,
    input: () => "https://example.test/",
    allowed: ["plain"],
    saysYes: (answer) => answer !== null,
  },
  "/events/file-actions.checkEventLink": {
    who: "everyone",
    input: () => "not a link",
    allowed: ["plain"],
    saysYes: (answer) => !!(answer as { ok: boolean }).ok,
  },

  // ---- Minutes ----
  "event-minutes.checkMinutesLink": linksMinutes({
    url: "https://example.test/",
  }),
  "POST /api/event-minutes/check": linksMinutes(
    {},
    {
      input: (w) => ({
        body: { eventId: w.events.coming, url: "https://example.test/" },
      }),
      refused: [
        "plain",
        "goer",
        "otherEditor",
        {
          as: "chair",
          input: (w) => ({
            body: {
              eventId: w.events.otherComing,
              url: "https://example.test/",
            },
          }),
        },
      ],
    },
  ),
  "event-minutes.linkMinutes": linksMinutes(
    { url: "https://example.test/" },
    { stopsLater: true },
  ),
  "event-minutes.turnOnMinutesSharing": {
    who: `${RUNS_OR_EDITS}, and Manage shared files, for an event they can see, when they hold a position with a Google account`,
    // The one in the first group runs the event, and holds such a position.
    given: async (w) => {
      await w.db
        .update(w.tables.positions)
        .set({ accountEmail: "position@example.test" })
        .where(w.is(w.tables.positions.id, w.position));
      await w.db.insert(w.tables.eventChairs).values({
        eventId: w.events.coming,
        memberId: w.people.inGroup,
      });
    },
    input: on("coming", pickedMinutes),
    allowed: ["inGroup"],
    refused: [
      "plain",
      "chair",
      { as: "inGroup", input: on("otherComing", pickedMinutes) },
    ],
  },
  "event-minutes.unlinkMinutes": linksMinutes({}, { given: minutes }),

  // ---- Check-in ----
  "check-in.openCheckIn": runs("coming", { latitude: 0, longitude: 0 }),
  "check-in.checkInScreen": runs("coming"),
  "check-in.checkInByHand": runs(
    "coming",
    {},
    {
      input: (w) => ({ eventId: w.events.coming, memberIds: [w.people.goer] }),
      refused: [
        "plain",
        "goer",
        "editor",
        "all-but:close-events",
        {
          as: "chair",
          input: (w) => ({
            eventId: w.events.otherComing,
            memberIds: [w.people.goer],
          }),
        },
      ],
    },
  ),
  "check-in.scanCheckIn": {
    who: "the member HQ gave the pass to, from a code on the organiser's screen",
    given: async (w) => {
      await w.db
        .update(w.tables.events)
        .set({
          startsAt: w.hours(0),
          checkInKey: "made-up",
          locations: [{ text: "https://zoom.us/j/1", note: "" }],
        })
        .where(w.is(w.tables.events.id, w.events.coming));
    },
    input: async (w) => ({
      eventId: w.events.coming,
      pass: w.pass(w.events.coming, w.people.goer, "made-up"),
    }),
    allowed: ["goer"],
    refused: ["plain", "chair"],
    saysYes: (answer) =>
      (answer as { data?: { outcome: string } }).data?.outcome === "checked-in",
  },
  "check-in.checkInByCode": {
    who: "anyone signed in who can read the code on the organiser's screen",
    input: () => ({ code: "000000" }),
    given: (w) =>
      w.db
        .update(w.tables.events)
        .set({
          startsAt: w.hours(0),
          checkInKey: "made-up",
          offersTypedCode: true,
        })
        .where(w.is(w.tables.events.id, w.events.coming)),
    allowed: [
      {
        as: "goer",
        input: (w) => ({ code: w.typed(w.events.coming, "made-up") }),
      },
    ],
    refused: ["goer"],
    saysYes: (answer) =>
      (answer as { data?: { outcome: string } }).data?.outcome === "checked-in",
  },
  "check-in.checkInByPhoto": {
    who: "the member who sent the photo, on the event's list or allowed to walk in",
    given: async (w) => {
      await w.db
        .update(w.tables.events)
        .set({ startsAt: w.hours(0) })
        .where(w.is(w.tables.events.id, w.events.coming));
      await uploadedBy("check-in-photo", "coming", "goer")(w);
    },
    input: on("coming", { fileId: upload }),
    allowed: ["goer"],
    refused: [
      "plain",
      "chair",
      { as: "goer", input: on("forGroup", { fileId: upload }) },
    ],
  },

  "POST /api/check-in": {
    who: "the member HQ gave the pass to, from a code on the organiser's screen",
    given: (w) =>
      w.db
        .update(w.tables.events)
        .set({
          startsAt: w.hours(0),
          checkInKey: "made-up",
          locations: [{ text: "https://zoom.us/j/1", note: "" }],
        })
        .where(w.is(w.tables.events.id, w.events.coming)),
    input: (w) => ({
      body: {
        eventId: w.events.coming,
        pass: w.pass(w.events.coming, w.people.goer, "made-up"),
      },
    }),
    allowed: ["goer"],
    refused: ["plain", "chair"],
    saysYes: async (answer) =>
      (await (answer as Response).clone().json()).data?.outcome ===
      "checked-in",
  },

  // ---- Closing ----
  "closing.saveDecisions": runs(
    "past",
    { decisions: [{ memberId: "10000000-0000-4000-8000-000000000008" }] },
    // The person isn't on the list, which is only looked at after.
    { stopsLater: true },
  ),
  "closing.closeEvent": runs("past"),
  "closing.reopenEvent": runs("past", {}, { given: closed }),
  "closing.approveClose": {
    who: "the event's organiser and Close events, never whoever closed it",
    given: closed,
    input: on("past"),
    allowed: ["organiser", "only:close-events", "admin"],
    refused: [
      "plain",
      "editor",
      // The chair who closed it.
      "chair",
      "all-but:close-events",
      { as: "organiser", input: on("otherPast") },
      {
        as: "organiser",
        given: (w) =>
          w.db
            .update(w.tables.events)
            .set({ closedByMemberId: w.people.organiser })
            .where(w.is(w.tables.events.id, w.events.past)),
      },
    ],
  },

  // ---- Carpools ----
  "carpools.offerToDrive": {
    who: "whoever is signed up for the event",
    input: on("coming", { seats: 2 }),
    allowed: ["goer"],
    refused: [
      "plain",
      "admin",
      { as: "goer", input: on("otherComing", { seats: 2 }) },
    ],
  },
  "carpools.changeSeats": {
    who: "the car's driver, signed up for the event",
    given: car,
    input: on("coming", { seats: 3 }),
    allowed: ["goer"],
    refused: ["plain", { as: "other", given: signedUp("other") }],
    saysYes: (answer) => (answer as { ok: boolean }).ok,
  },
  "carpools.stopDriving": {
    who: "the car's driver, signed up for the event",
    given: car,
    input: on("coming"),
    allowed: ["goer"],
    refused: ["plain", { as: "goer", input: on("otherComing") }],
  },
  "carpools.takeSeat": {
    who: "whoever is signed up for the event",
    given: car,
    input: (w) => ({ eventId: w.events.coming, driverId: w.people.goer }),
    allowed: [{ as: "other", given: signedUp("other") }],
    refused: ["other", "admin"],
  },
  "carpools.leaveCar": {
    who: "whoever is signed up for the event, from their own seat",
    given: car,
    input: on("coming"),
    allowed: [{ as: "other", given: signedUp("other") }],
    refused: ["other", { as: "goer", input: on("otherComing") }],
  },

  // ---- Calendars ----
  "calendars.setCalendarEditors": {
    who: "the calendar's editors, and Edit all calendars",
    input: (w) => ({ calendarId: w.calendar, editors: [] }),
    allowed: ["editor", "only:edit-all-calendars", "admin"],
    refused: [
      "plain",
      "otherEditor",
      "all-but:edit-all-calendars",
      {
        as: "editor",
        input: (w) => ({ calendarId: w.otherCalendar, editors: [] }),
      },
    ],
  },
  "calendars.describeCalendarSharing": {
    who: "whoever can see a calendar that's open to everyone, and Share calendars",
    input: (w) => ({ calendarId: w.calendar }),
    allowed: ["plain", "only:share-calendars"],
    refused: [
      {
        as: "plain",
        given: (w) =>
          w.db
            .insert(w.tables.calendarAudiences)
            .values({ calendarId: w.calendar, groupId: w.group }),
      },
    ],
  },
  "calendar-suggesters.setSuggestingEvents": {
    input: () => ({ on: true }),
    allowed: ["only:manage-calendars", "admin"],
    refused: ["plain", "editor", "all-but:manage-calendars"],
  },
  "calendar-suggesters.changeSuggesters": {
    who: "the calendar's editors, Edit all calendars, and Manage calendars",
    call: async (w, asker, input) =>
      (
        await import("@/server/actions/calendar-suggesters.ts")
      ).addCalendarSuggesters(w.db, asker, input),
    input: (w) => ({
      calendarId: w.calendar,
      who: [{ kind: "group", id: w.group }],
    }),
    allowed: [
      "editor",
      "only:edit-all-calendars",
      "only:manage-calendars",
      "admin",
    ],
    refused: [
      "plain",
      "otherEditor",
      "only:share-calendars",
      {
        as: "editor",
        input: (w) => ({
          calendarId: w.otherCalendar,
          who: [{ kind: "group", id: w.group }],
        }),
      },
    ],
  },
  "calendar-view.setCalendarColor": {
    who: "Manage calendars; for a requirement's calendar, Set requirements",
    input: (w) => ({ calendarId: w.calendar, color: "red" }),
    allowed: ["only:manage-calendars", "admin"],
    refused: [
      "plain",
      "editor",
      "only:set-requirements",
      "all-but:manage-calendars",
    ],
  },
  "calendar-view.setCalendarHidden": {
    who: "the member themself, in their own view",
    input: (w) => ({ calendarId: w.calendar, hidden: true }),
    allowed: ["plain"],
    refused: [
      {
        as: "plain",
        input: () => ({
          calendarId: "10000000-0000-4000-8000-000000000009",
          hidden: true,
        }),
      },
    ],
  },
  "calendar-view.saveCalendarView": { who: "everyone" },
  "calendars.shareCalendar": shares,
  "calendars.unshareCalendar": shares,
  "calendars.subscribeCalendar": {
    add: { googleId: "made-up@group.calendar.google.com" },
  },
} satisfies Area;
