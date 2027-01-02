// Acceptance tests for suggested events, server side. Vitest + PGlite, with
// Google Calendar, QStash and the weekly email's sending faked. The screens are
// in suggested-events.spec.ts.
//
// A member who is a suggester on a calendar and has no edit access to a
// calendar saves an event that waits: `events.suggestion_state` is "waiting"
// until someone who can edit that calendar approves it (null, an ordinary
// event) or declines it ("declined", which the suggester can edit and submit
// again). While it waits, only the suggester and those editors see it; declined,
// it's on the suggester's calendar and list alone, though editors can still open
// its page. Until approved it takes no sign-ups, counts toward nothing and reaches nothing outside HQ.
//
// The interface these tests build to:
//   server/actions/events.ts
//     createEvent(db, actor, event)                     suggests, as above
//     approveSuggestion  "events.approve-suggestion"    { eventId }
//     declineSuggestion  "events.decline-suggestion"    { eventId, reason? }
//     updateEvent / deleteEvent                         the suggester's own
//   Notification kinds "event-suggested", "suggestion-approved" and
//   "suggestion-declined"; the setting row for the last two is
//   "suggestion-answered".
//
// The queries are checked against rows put straight into the suggestion
// columns, so each one is proven on its own, whatever makes the suggestion.
import { and, asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as eventActions from "@/server/actions/events.ts";
import { setNotificationChoice } from "@/server/actions/notification-settings.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import {
  loadCalendarView,
  loadUpcomingEvents,
} from "@/server/calendar-view.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { listEventsToClose } from "@/server/closing.ts";
import * as s from "@/server/db/schema.ts";
import { weeklyEventsHandlers } from "@/server/email/weekly-events.ts";
import { canSeeEvent, getEvent } from "@/server/events.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  checkGoogleCalendars,
  googleCalendarHandlers,
} from "@/server/google/calendar-sync.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createCloseReminderTask } from "@/server/notifications/close-reminders.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { percentageProgress } from "@/server/progress.ts";
import { reportData } from "@/server/report-builder.ts";
import { search } from "@/server/search.ts";
import { createTestDb } from "../support/db.ts";
import { createFakeCalendarApi } from "./fake-google-calendar-api.ts";
import { createFakeQstash } from "./fake-qstash.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { letMemberSuggestOn } from "./suggester-db-helpers.ts";
import { accountSetting } from "../support/google-accounts.ts";

vi.setConfig({ testTimeout: 120_000 });

// What the weekly email would have sent, instead of sending it.
const mail = vi.hoisted(() => ({ sent: [] as unknown[] }));
vi.mock("@/server/email/send.ts", async (original) => ({
  ...(await original<typeof import("@/server/email/send.ts")>()),
  sendEmails: async ({ emails }: { emails: unknown[] }) => {
    mail.sent.push(...emails);
  },
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = any;
// Read through the module so a missing action fails only the tests using it.
const actions = eventActions as unknown as Record<
  string,
  (db: unknown, actor: unknown, input: unknown) => Promise<Result>
>;

// Wednesday, noon in the chapter (America/Los_Angeles).
const NOW = new Date("2027-02-10T20:00:00Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  vi.stubEnv("BETTER_AUTH_SECRET", "suggested-events-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  mail.sent.length = 0;
  clearSwitchCache();
  pinClock(NOW);
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

const ok = (r: Result) => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
};

async function world() {
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: any, values: any): Promise<any> =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((await db.insert(table).values(values).returning()) as any[])[0];

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await db.insert(s.featureSwitches).values(
    ["requirements", "events", "notifications"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  await db
    .insert(s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  clearSwitchCache();

  let n = 0;
  const person = async (
    firstName: string,
    lastName: string,
    ...permissions: string[]
  ) => {
    const m = await insert(s.members, {
      firstName,
      lastName,
      email: `member${++n}@example.test`,
    });
    await acceptInvitation(db, m);
    if (permissions.length) {
      const role = await insert(s.roles, { name: `Role ${n}` });
      for (const permission of permissions) {
        await db
          .insert(s.rolePermissions)
          .values({ roleId: role.id, permission });
      }
      await db
        .insert(s.grants)
        .values({ roleId: role.id, termId: term.id, memberId: m.id });
    }
    return { id: m.id as string, actor: { memberId: m.id as string } };
  };

  const suggester = await person("Jordan", "Lee");
  const editor = await person("Diego", "Flores");
  const allEditor = await person("Priya", "Raman", "edit-all-calendars");
  const otherEditor = await person("Marcus", "Brown");
  const officer = await person("Sam", "Okafor", "close-events", "view-reports");
  const plain = await person("Taylor", "Brooks");

  // Whoever creates a requirement becomes an editor of its calendar, so a
  // member used for nothing else makes them and is taken off again, with no
  // address so they get none of the emails counted below.
  const setter = await person("Robin", "Setter", "set-requirements");
  await db
    .update(s.members)
    .set({ email: null })
    .where(eq(s.members.id, setter.id));
  const requirement = async (name: string) => {
    const id = ok(
      await createRequirement(db, setter.actor, { name, kind: "hours" }),
    ).id as string;
    const [calendar] = await db
      .select({ id: s.calendars.id })
      .from(s.calendars)
      .where(eq(s.calendars.requirementId, id));
    return { id, calendarId: calendar!.id };
  };
  const service = await requirement("Service");
  const social = await requirement("Social");
  await db
    .delete(s.calendarEditors)
    .where(eq(s.calendarEditors.memberId, setter.id));
  await db.insert(s.calendarEditors).values([
    { calendarId: service.calendarId, memberId: editor.id },
    { calendarId: social.calendarId, memberId: otherEditor.id },
  ]);

  /** Lets a member suggest on both calendars, and turns suggesting on. */
  const letSuggest = (who: { id: string }) =>
    letMemberSuggestOn(db, { memberId: who.id, termId: term.id }, [
      service.calendarId,
      social.calendarId,
    ]);
  await letSuggest(suggester);

  /** Those a waiting or declined suggestion is hidden from. */
  const others = [plain, otherEditor, officer];
  /** The suggester and the calendar's editors. */
  const insiders = [suggester, editor, allEditor];

  const input = (over: Record<string, unknown> = {}) => ({
    title: "Movie night on the lawn",
    starts: "2027-03-02T19:00",
    ends: "2027-03-02T21:00",
    attendCredit: [{ requirementId: service.id, credit: "2h" }],
    ...over,
  });

  const row = async (id: string) =>
    (await db.select().from(s.events).where(eq(s.events.id, id)))[0]!;

  const suggest = async (over: Record<string, unknown> = {}) =>
    ok(await actions.createEvent!(db, suggester.actor, input(over)))
      .id as string;
  const approve = (who: { actor: unknown }, eventId: string) =>
    actions.approveSuggestion!(db, who.actor, { eventId });
  const decline = (who: { actor: unknown }, eventId: string, reason?: string) =>
    actions.declineSuggestion!(db, who.actor, { eventId, reason });

  /** A suggestion written straight into the columns. */
  const stored = async (
    state: "waiting" | "declined",
    over: Record<string, unknown> = {},
  ) => {
    const id = ok(
      await actions.createEvent!(db, allEditor.actor, {
        ...input(over),
        organiserId: suggester.id,
      }),
    ).id as string;
    await db
      .update(s.events)
      .set({
        suggestedByMemberId: suggester.id,
        suggestionState: state,
        ...(state === "declined"
          ? {
              suggestionDecidedByMemberId: editor.id,
              suggestionDecidedAt: NOW,
            }
          : {}),
      })
      .where(eq(s.events.id, id));
    return id;
  };
  /** An ordinary event, the control that shows a query returns events at all. */
  const normal = async (over: Record<string, unknown> = {}) =>
    ok(
      await actions.createEvent!(db, allEditor.actor, {
        ...input({ title: "Movie club", ...over }),
      }),
    ).id as string;

  /** A member's notifications of one kind, as plain sentences. */
  const told = async (who: { id: string }, kind: string) =>
    (
      await db
        .select()
        .from(s.notifications)
        .where(
          and(
            eq(s.notifications.memberId, who.id),
            eq(s.notifications.kind, kind),
          ),
        )
    ).map((r) => ({
      text: (r.parts as { text: string }[]).map((p) => p.text).join(""),
      href: r.href,
      icon: r.icon,
    }));

  return {
    db,
    insert,
    term,
    service,
    social,
    suggester,
    editor,
    allEditor,
    otherEditor,
    officer,
    plain,
    others,
    insiders,
    everyone: [...others, ...insiders],
    person,
    letSuggest,
    input,
    row,
    suggest,
    approve,
    decline,
    stored,
    normal,
    told,
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** The chapter events on a member's calendar for March. */
const onCalendar = async (w: World, who: { id: string }) =>
  (
    await loadCalendarView(w.db, who.id, {
      from: new Date("2027-03-01T08:00:00Z"),
      to: new Date("2027-04-01T07:00:00Z"),
    })
  ).entries.flatMap((e) => (e.kind === "chapter" ? [e.eventId] : []));

/** The upcoming events Home and its blocks are made from. */
const onHome = async (w: World, who: { id: string }) => {
  const { signedUp, open } = await loadUpcomingEvents(
    w.db,
    who.id,
    await loadAccess(w.db, who.id),
  );
  return [...signedUp, ...open].map((e) => e.id);
};

const opens = async (w: World, who: { id: string }, eventId: string) =>
  canSeeEvent(await loadAccess(w.db, who.id), (await getEvent(w.db, eventId))!);

describe("Suggesting an event", () => {
  it("Confirm a member who may only suggest saves the event as waiting for approval, with them as the suggester and organiser", async () => {
    const w = await world();
    const id = await w.suggest();
    expect(await w.row(id)).toMatchObject({
      suggestionState: "waiting",
      suggestedByMemberId: w.suggester.id,
      organiserMemberId: w.suggester.id,
      suggestionDecidedByMemberId: null,
      suggestionDecidedAt: null,
    });
  });

  it("Confirm someone who can edit the calendar creates a normal event with no approval step, even holding the suggest permission", async () => {
    const w = await world();
    const both = await w.person("Casey", "Ng");
    await w.letSuggest(both);
    await w.db
      .insert(s.calendarEditors)
      .values({ calendarId: w.service.calendarId, memberId: both.id });
    for (const who of [w.editor, w.allEditor, both]) {
      const id = ok(await actions.createEvent!(w.db, who.actor, w.input()))
        .id as string;
      expect(await w.row(id)).toMatchObject({
        suggestionState: null,
        suggestedByMemberId: null,
      });
      expect(await onCalendar(w, w.plain)).toContain(id);
    }
    expect(await w.told(w.editor, "event-suggested")).toEqual([]);
  });

  it("Confirm a member without the permission is refused when they create an event through the action", async () => {
    const w = await world();
    for (const who of [w.plain, w.officer]) {
      expect(
        await actions.createEvent!(w.db, who.actor, w.input()),
      ).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect(await w.db.select().from(s.events)).toEqual([]);
  });

  it("Confirm the editors of the calendar a suggestion would go on are told about it, and nobody else is", async () => {
    const w = await world();
    const id = await w.suggest();
    expect(await w.told(w.editor, "event-suggested")).toEqual([
      {
        text: "Jordan Lee suggested Movie night on the lawn on Tue, Mar 2.",
        href: `/events/${id}`,
        icon: "calendar-plus",
      },
    ]);
    for (const who of [w.suggester, w.plain, w.otherEditor, w.officer]) {
      expect(await w.told(who, "event-suggested")).toEqual([]);
    }
  });
});

describe("A suggestion that isn't approved stays hidden", () => {
  for (const state of ["waiting", "declined"] as const) {
    it(`Confirm a ${state} suggestion is on the calendar of ${state === "waiting" ? "its suggester and the calendar's editors" : "its suggester alone"}, and its page opens for them and the editors`, async () => {
      const w = await world();
      const id = await w.stored(state);
      const control = await w.normal();
      for (const who of w.others) {
        const seen = await onCalendar(w, who);
        expect(seen).toContain(control);
        expect(seen).not.toContain(id);
        expect(await opens(w, who, id)).toBe(false);
      }
      for (const who of w.insiders) {
        // Once declined it leaves the editors' calendars; they can still open
        // it to see what was decided.
        if (state === "waiting" || who === w.suggester) {
          expect(await onCalendar(w, who)).toContain(id);
        } else {
          expect(await onCalendar(w, who)).not.toContain(id);
        }
        expect(await opens(w, who, id)).toBe(true);
      }
    });

    it(`Confirm a ${state} suggestion is on nobody's Home and not found by another member's search`, async () => {
      const w = await world();
      const id = await w.stored(state);
      const control = await w.normal();
      for (const who of w.everyone) {
        const home = await onHome(w, who);
        expect(home).toContain(control);
        expect(home).not.toContain(id);
      }
      for (const who of w.others) {
        const found = (
          await search(w.db, await loadAccess(w.db, who.id), {
            q: "Movie",
            types: ["events"],
          })
        ).flatMap((g) => g.rows.map((r) => r.label));
        expect(found).toEqual(["Movie club"]);
      }
    });

    it(`Confirm the weekly email leaves a ${state} suggestion out`, async () => {
      const w = await world();
      // The week after Sunday Feb 14, 6:00 PM in the chapter.
      const week = { starts: "2027-02-16T19:00", ends: "2027-02-16T21:00" };
      await w.stored(state, week);
      await w.normal(week);
      await weeklyEventsHandlers()["weekly-events"]!({
        db: w.db,
        payload: { sendAt: "2027-02-15T02:00:00.000Z" },
      } as never);
      const sent = mail.sent as { text: string }[];
      expect(sent).toHaveLength(w.everyone.length);
      for (const email of sent) {
        expect(email.text).toContain("Movie club");
        expect(email.text).not.toContain("Movie night on the lawn");
      }
    });
  }

  it("Confirm nobody can sign up for a suggestion that isn't approved, not even its suggester or the editors", async () => {
    const w = await world();
    for (const state of ["waiting", "declined"] as const) {
      const id = await w.stored(state, { volunteerChairs: 3 });
      for (const who of w.everyone) {
        expect(
          (await actions.signUpForEvent!(w.db, who.actor, { id })).ok,
        ).toBe(false);
        expect(
          (await actions.volunteerToChair!(w.db, who.actor, { id })).ok,
        ).toBe(false);
      }
      for (const who of [w.suggester, w.editor, w.allEditor]) {
        expect(
          (
            await actions.addToEventList!(w.db, who.actor, {
              eventId: id,
              memberIds: [w.plain.id],
            })
          ).ok,
        ).toBe(false);
      }
    }
    expect(await w.db.select().from(s.eventSignUps)).toEqual([]);
    expect(await w.db.select().from(s.eventChairs)).toEqual([]);
  });

  it("Confirm a suggestion counts toward nobody's percentage attendance until it's approved", async () => {
    const w = await world();
    await w.db
      .update(s.requirements)
      .set({ kind: "percentage" })
      .where(eq(s.requirements.id, w.service.id));
    await w.db
      .insert(s.requirementTerms)
      .values({ requirementId: w.service.id, termId: w.term.id })
      .onConflictDoNothing();
    // A percentage requirement's credit is a whole number, not a duration.
    const credit = {
      attendCredit: [{ requirementId: w.service.id, credit: "1" }],
    };
    await w.normal(credit);
    const figures = async () =>
      Promise.all(
        w.everyone.map((who) =>
          percentageProgress(w.db, who.id, w.service.id, w.term.id),
        ),
      );
    const before = await figures();
    // The ordinary event counts, so the figures can be seen to move.
    expect(before.map((f) => f.total)).toEqual(w.everyone.map(() => 1));
    const past = {
      ...credit,
      starts: "2027-02-02T19:00",
      ends: "2027-02-02T21:00",
    };
    const coming = await w.stored("waiting", credit);
    await w.stored("waiting", past);
    await w.stored("declined", credit);
    await w.stored("declined", past);
    expect(await figures()).toEqual(before);

    ok(await w.approve(w.editor, coming));
    // Only the approved one joins the count, as an event still to come.
    expect((await figures()).map((f) => [f.total, f.left])).toEqual(
      before.map((f) => [f.total + 1, f.left + 1]),
    );
  });

  it("Confirm a suggestion whose date went by is in nobody's list of events to close and sends no close reminder", async () => {
    const w = await world();
    // Ended yesterday evening.
    const past = { starts: "2027-02-09T19:00", ends: "2027-02-09T21:00" };
    const waiting = await w.stored("waiting", past);
    const declined = await w.stored("declined", past);
    const control = await w.normal(past);
    for (const who of w.everyone) {
      const { toClose, toApprove } = await listEventsToClose(
        w.db,
        await loadAccess(w.db, who.id),
      );
      const listed = [...toClose, ...toApprove].map((e) => e.id);
      expect(listed).not.toContain(waiting);
      expect(listed).not.toContain(declined);
    }
    await createCloseReminderTask()({ db: w.db, qstash: null });
    for (const who of w.everyone) {
      for (const n of await w.told(who, "event-to-close")) {
        expect(n.href).toBe(`/events/${control}/close`);
      }
    }
    expect(await w.told(w.officer, "event-to-close")).toHaveLength(1);
    expect(await w.told(w.suggester, "event-to-close")).toEqual([]);
  });

  it("Confirm the events report leaves out waiting and declined suggestions", async () => {
    const w = await world();
    const waiting = await w.stored("waiting");
    const declined = await w.stored("declined");
    const control = await w.normal();
    const { rows } = await reportData(
      w.db,
      await loadAccess(w.db, w.officer.id),
      "events",
      w.term.id,
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(control);
    expect(ids).not.toContain(waiting);
    expect(ids).not.toContain(declined);
  });

  it("Confirm Google Calendar gets no copy of a suggestion, from saving it or from the daily check, until it's approved", async () => {
    const w = await world();
    const env = {
      GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
      GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
      ...accountSetting(
        "calendar",
        "calendar@example.test",
        "calendar-refresh-token",
      ),
    };
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    await w.db
      .insert(s.featureSwitches)
      .values({ name: "google-calendars", state: "everyone" });
    clearSwitchCache();
    const api = createFakeCalendarApi();
    const deps = {
      fetch: api.fetch,
      env: { ...process.env, ...env },
      qstash: createFakeQstash(),
    };
    const sync = async () => {
      // Twice: the first delivery may only make the calendar.
      for (let i = 0; i < 2; i++) {
        await processOutbox(w.db, googleCalendarHandlers(deps));
      }
      await checkGoogleCalendars(w.db, deps);
      await processOutbox(w.db, googleCalendarHandlers(deps));
    };
    const copy = (id: string) => api.find(id.replaceAll("-", ""));

    const control = await w.normal();
    const waiting = await w.suggest();
    const declined = await w.suggest({ title: "Karaoke" });
    ok(await w.decline(w.editor, declined));
    await sync();
    expect(copy(control)).toBeTruthy();
    expect(copy(waiting)).toBeNull();
    expect(copy(declined)).toBeNull();

    ok(await w.approve(w.editor, waiting));
    await sync();
    expect(copy(waiting)?.calendar).toBe("Service");
    expect(copy(declined)).toBeNull();
  });
});

describe("Approving", () => {
  it("Confirm approving puts the suggestion on the calendar for everyone, with sign-ups following its own settings", async () => {
    const w = await world();
    const open = await w.suggest({
      attendanceLimit: 1,
      reminder: "evening-before",
    });
    const later = await w.suggest({
      title: "Karaoke",
      signUpsOpen: "2027-02-20T09:00",
    });
    expect(ok(await w.approve(w.editor, open)).dates).toBe(1);
    ok(await w.approve(w.allEditor, later));

    expect(await w.row(open)).toMatchObject({
      suggestionState: null,
      suggestionDecidedByMemberId: w.editor.id,
      suggestionDecidedAt: NOW,
      organiserMemberId: w.suggester.id,
    });
    for (const who of w.others) {
      expect(await onCalendar(w, who)).toEqual(
        expect.arrayContaining([open, later]),
      );
      expect(await onHome(w, who)).toContain(open);
      expect(await opens(w, who, open)).toBe(true);
    }
    // Its reminder is waiting to be sent.
    expect(
      await w.db
        .select()
        .from(s.scheduledJob)
        .where(eq(s.scheduledJob.kind, "event-reminder")),
    ).toContainEqual(expect.objectContaining({ payload: { eventId: open } }));
    ok(await actions.signUpForEvent!(w.db, w.plain.actor, { id: open }));
    // Its own limit of one, and its own opening time, still hold.
    expect(
      (await actions.signUpForEvent!(w.db, w.officer.actor, { id: open })).ok,
    ).toBe(false);
    expect(
      (await actions.signUpForEvent!(w.db, w.plain.actor, { id: later })).ok,
    ).toBe(false);
  });

  it("Confirm only someone who can edit the suggestion's calendar can approve or decline it", async () => {
    const w = await world();
    const id = await w.suggest();
    for (const who of [w.suggester, ...w.others]) {
      for (const r of [await w.approve(who, id), await w.decline(who, id)]) {
        expect(r.ok).toBe(false);
        expect(["forbidden", "not-found"]).toContain(r.error);
      }
    }
    expect(await w.row(id)).toMatchObject({
      suggestionState: "waiting",
      suggestionDecidedByMemberId: null,
    });
  });

  it("Confirm a suggestion whose date has passed can't be approved", async () => {
    const w = await world();
    const id = await w.suggest();
    pinClock(new Date("2027-03-09T20:00:00Z"));
    for (const who of [w.editor, w.allEditor]) {
      expect((await w.approve(who, id)).ok).toBe(false);
    }
    expect((await w.row(id)).suggestionState).toBe("waiting");
    expect(await onCalendar(w, w.plain)).not.toContain(id);
    expect(await w.told(w.suggester, "suggestion-approved")).toEqual([]);
  });

  it("Confirm the suggester is told once when it's approved, by the channels they chose", async () => {
    const w = await world();
    const id = await w.suggest();
    ok(await w.approve(w.editor, id));
    await w.approve(w.allEditor, id);
    expect(await w.told(w.suggester, "suggestion-approved")).toEqual([
      {
        text: "Movie night on the lawn was approved by Diego Flores. It's on the calendar.",
        href: `/events/${id}`,
        icon: "calendar-check",
      },
    ]);
    const emails = async () =>
      (
        await w.db
          .select()
          .from(s.outbox)
          .where(eq(s.outbox.kind, "notification-email"))
      ).map((o) => (o.payload as { subject: string }).subject);
    expect(await emails()).toContain("Movie night on the lawn was approved");

    ok(
      await setNotificationChoice(w.db, w.suggester.actor, {
        kind: "suggestion-answered" as never,
        channel: "email",
        on: false,
      }),
    );
    const second = await w.suggest({ title: "Karaoke" });
    ok(await w.approve(w.editor, second));
    expect(await w.told(w.suggester, "suggestion-approved")).toHaveLength(2);
    expect(await emails()).not.toContain("Karaoke was approved");
  });
});

describe("Declining", () => {
  it("Confirm declining keeps the event off the calendar and tells the suggester, with the reason when there is one", async () => {
    const w = await world();
    const withReason = await w.suggest();
    const without = await w.suggest({ title: "Karaoke" });
    ok(
      await w.decline(
        w.editor,
        withReason,
        "We already have a social that night.",
      ),
    );
    ok(await w.decline(w.editor, without));

    expect(await w.row(withReason)).toMatchObject({
      suggestionState: "declined",
      suggestionDecidedByMemberId: w.editor.id,
      suggestionDecidedAt: NOW,
    });
    expect(await onCalendar(w, w.plain)).toEqual([]);
    const told = await w.told(w.suggester, "suggestion-declined");
    expect(told).toHaveLength(2);
    expect(told).toEqual(
      expect.arrayContaining([
        {
          text: 'Movie night on the lawn was declined by Diego Flores: "We already have a social that night."',
          href: `/events/${withReason}`,
          icon: "calendar-x",
        },
        {
          text: "Karaoke was declined by Diego Flores.",
          href: `/events/${without}`,
          icon: "calendar-x",
        },
      ]),
    );
    expect(
      (
        await w.db
          .select()
          .from(s.outbox)
          .where(eq(s.outbox.kind, "notification-email"))
      ).map((o) => (o.payload as { subject: string }).subject),
    ).toContain("Movie night on the lawn was declined");
  });

  it("Confirm the suggester editing a declined event submits it again, and editing a waiting one keeps it waiting", async () => {
    const w = await world();
    const id = await w.suggest();
    const edit = async (who: { actor: unknown }, title: string) =>
      ok(
        await actions.updateEvent!(w.db, who.actor, {
          ...w.input({ title, starts: "2027-03-09T19:00" }),
          ends: "2027-03-09T21:00",
          id,
        }),
      );

    await edit(w.suggester, "Movie night outside");
    expect(await w.row(id)).toMatchObject({
      title: "Movie night outside",
      suggestionState: "waiting",
    });
    // The approver can change it before deciding.
    await edit(w.editor, "Movie night on the quad");
    expect((await w.row(id)).suggestionState).toBe("waiting");

    ok(await w.decline(w.editor, id, "Pick another night."));
    const before = (await w.told(w.editor, "event-suggested")).length;
    await edit(w.suggester, "Movie night, a week later");
    expect(await w.row(id)).toMatchObject({
      suggestionState: "waiting",
      suggestedByMemberId: w.suggester.id,
      suggestionDecidedByMemberId: null,
      suggestionDecidedAt: null,
      suggestionDeclineReason: null,
    });
    expect(await w.told(w.editor, "event-suggested")).toHaveLength(before + 1);
    expect(await onCalendar(w, w.plain)).not.toContain(id);
  });

  it("Confirm the suggester can delete their own suggestion", async () => {
    const w = await world();
    const id = await w.suggest();
    ok(await actions.deleteEvent!(w.db, w.suggester.actor, { id }));
    expect(await w.db.select().from(s.events)).toEqual([]);
  });
});

// Three Tuesdays from Feb 16, 7:00 to 9:00 PM; NOW is Wednesday Feb 10, noon.
const WEEKLY = {
  starts: "2027-02-16T19:00",
  ends: "2027-02-16T21:00",
  repeat: { every: 1, unit: "week", ends: { after: 3 } },
};
/** After the first of those Tuesdays, before the second. */
const AFTER_THE_FIRST = new Date("2027-02-18T20:00:00Z");

/** The ids of every date of an event's series, earliest first. */
const datesOf = async (w: World, id: string) => {
  const { seriesId } = await w.row(id);
  return (
    await w.db
      .select({ id: s.events.id })
      .from(s.events)
      .where(eq(s.events.seriesId, seriesId!))
      .orderBy(asc(s.events.startsAt))
  ).map((e) => e.id);
};
const statesOf = async (w: World, ids: string[]) =>
  Promise.all(ids.map(async (id) => (await w.row(id)).suggestionState));

/** The suggester or an editor saving one date with new times. */
const save = (
  w: World,
  who: { actor: unknown },
  id: string,
  starts: string,
  ends: string,
  title = "Movie night, moved",
) =>
  actions.updateEvent!(w.db, who.actor, {
    ...w.input({ title, starts, ends }),
    id,
  });

const expectEndsRefused = (r: Result) => {
  expect(r).toMatchObject({ ok: false, error: "invalid-input" });
  expect(r.fieldErrors.ends).toEqual([
    "Choose a later date or time. An officer can't approve an event that's already over.",
  ]);
};

describe("A suggestion's date", () => {
  it("Confirm someone who may only suggest can't submit an event that has already ended, and nobody is told", async () => {
    const w = await world();
    for (const over of [
      // Last week, this morning, and all of yesterday.
      { starts: "2027-02-02T19:00", ends: "2027-02-02T21:00" },
      { starts: "2027-02-10T09:00", ends: "2027-02-10T11:00" },
      { starts: "2027-02-09T00:00", ends: "2027-02-09T00:00", allDay: true },
      // A repeating one goes by its first date, whatever comes after it.
      { ...WEEKLY, starts: "2027-02-09T19:00", ends: "2027-02-09T21:00" },
    ]) {
      expectEndsRefused(
        await actions.createEvent!(w.db, w.suggester.actor, w.input(over)),
      );
    }
    expect(await w.db.select().from(s.events)).toEqual([]);
    expect(await w.told(w.editor, "event-suggested")).toEqual([]);
  });

  it("Confirm an event that hasn't ended yet can be suggested, even once it has started", async () => {
    const w = await world();
    for (const over of [
      { starts: "2027-02-10T11:00", ends: "2027-02-10T13:00" },
      { starts: "2027-02-10T00:00", ends: "2027-02-10T00:00", allDay: true },
    ]) {
      expect((await w.row(await w.suggest(over))).suggestionState).toBe(
        "waiting",
      );
    }
  });

  it("Confirm an editor of the calendar can still create an event in the past", async () => {
    const w = await world();
    const id = await w.normal({
      starts: "2027-02-02T19:00",
      ends: "2027-02-02T21:00",
    });
    expect((await w.row(id)).suggestionState).toBeNull();
  });

  it("Confirm the suggester can't save a waiting suggestion with an end that has passed, while an editor still can", async () => {
    const w = await world();
    const id = await w.suggest();
    const past = ["2027-02-02T19:00", "2027-02-02T21:00"] as const;
    expectEndsRefused(await save(w, w.suggester, id, ...past));
    // Once its own date goes by, saving it as it stands is refused too.
    pinClock(new Date("2027-03-09T20:00:00Z"));
    expectEndsRefused(
      await save(w, w.suggester, id, "2027-03-02T19:00", "2027-03-02T21:00"),
    );
    expect(await w.row(id)).toMatchObject({
      title: "Movie night on the lawn",
      startsAt: new Date("2027-03-03T03:00:00Z"),
      suggestionState: "waiting",
    });
    ok(await save(w, w.editor, id, ...past, "Movie night, as it was"));
    expect((await w.row(id)).title).toBe("Movie night, as it was");
  });

  it("Confirm a declined suggestion whose date has passed can't be submitted again until the date is moved", async () => {
    const w = await world();
    const id = await w.suggest();
    ok(await w.decline(w.editor, id, "Pick another night."));
    pinClock(new Date("2027-03-09T20:00:00Z"));
    const told = (await w.told(w.editor, "event-suggested")).length;

    expectEndsRefused(
      await save(w, w.suggester, id, "2027-03-02T19:00", "2027-03-02T21:00"),
    );
    expect(await w.row(id)).toMatchObject({
      suggestionState: "declined",
      suggestionDeclineReason: "Pick another night.",
    });
    expect(await w.told(w.editor, "event-suggested")).toHaveLength(told);

    ok(await save(w, w.suggester, id, "2027-03-16T19:00", "2027-03-16T21:00"));
    expect((await w.row(id)).suggestionState).toBe("waiting");
    expect(await w.told(w.editor, "event-suggested")).toHaveLength(told + 1);
  });

  it("Confirm submitting a declined series again leaves the dates that have passed declined", async () => {
    const w = await world();
    const ids = await datesOf(w, await w.suggest(WEEKLY));
    ok(await w.decline(w.editor, ids[0]!, "Too soon."));
    pinClock(AFTER_THE_FIRST);

    ok(
      await save(
        w,
        w.suggester,
        ids[1]!,
        "2027-02-23T19:00",
        "2027-02-23T21:00",
      ),
    );
    expect(await statesOf(w, ids)).toEqual(["declined", "waiting", "waiting"]);
    expect(await w.row(ids[0]!)).toMatchObject({
      suggestionDecidedByMemberId: w.editor.id,
      suggestionDeclineReason: "Too soon.",
    });
  });

  it("Confirm an officer can decline a suggestion after its date passed, though not approve it, and the suggester is told why", async () => {
    const w = await world();
    const id = await w.suggest();
    pinClock(new Date("2027-03-09T20:00:00Z"));
    expect((await w.approve(w.editor, id)).ok).toBe(false);
    ok(await w.decline(w.editor, id, "We missed it, sorry."));
    expect(await w.row(id)).toMatchObject({
      suggestionState: "declined",
      suggestionDecidedByMemberId: w.editor.id,
      suggestionDeclineReason: "We missed it, sorry.",
    });
    expect(await w.told(w.suggester, "suggestion-declined")).toEqual([
      {
        text: 'Movie night on the lawn was declined by Diego Flores: "We missed it, sorry."',
        href: `/events/${id}`,
        icon: "calendar-x",
      },
    ]);
  });

  it("Confirm declining one date of a repeating suggestion declines every waiting date the officer can edit, passed ones included", async () => {
    const w = await world();
    const ids = await datesOf(w, await w.suggest(WEEKLY));
    // The last one was moved to a calendar this editor can't edit.
    await w.db
      .update(s.events)
      .set({ calendarId: w.social.calendarId })
      .where(eq(s.events.id, ids[2]!));
    pinClock(AFTER_THE_FIRST);

    ok(await w.decline(w.editor, ids[1]!));
    expect(await statesOf(w, ids)).toEqual(["declined", "declined", "waiting"]);
  });

  it("Confirm the passed date of a repeating suggestion can still be declined after the later ones are approved", async () => {
    const w = await world();
    const ids = await datesOf(w, await w.suggest(WEEKLY));
    pinClock(AFTER_THE_FIRST);
    expect((await w.approve(w.editor, ids[0]!)).ok).toBe(false);
    // It says how many went on, not counting the one that had passed.
    expect(ok(await w.approve(w.editor, ids[1]!)).dates).toBe(2);
    expect(await statesOf(w, ids)).toEqual(["waiting", null, null]);

    ok(await w.decline(w.editor, ids[0]!));
    expect(await statesOf(w, ids)).toEqual(["declined", null, null]);
  });

  it("Confirm the editors' notification about a repeating suggestion opens it at the next date waiting", async () => {
    const w = await world();
    const id = await w.suggest(WEEKLY);
    expect(
      (await w.told(w.editor, "event-suggested")).map((n) => n.href),
    ).toEqual([`/events/${id}?suggestion=next`]);
  });
});

describe("The audit log", () => {
  it("Confirm suggesting, approving and declining each write one audit entry, and a refusal writes none", async () => {
    const w = await world();
    const entries = async (id: string) =>
      (
        await w.db.select().from(s.auditLog).where(eq(s.auditLog.recordId, id))
      ).map((e) => [e.action, e.actorMemberId]);
    const a = await w.suggest();
    const b = await w.suggest({ title: "Karaoke" });
    expect(await entries(a)).toEqual([["events.create", w.suggester.id]]);

    await w.approve(w.plain, a);
    await w.decline(w.suggester, b);
    ok(await w.approve(w.editor, a));
    ok(await w.decline(w.allEditor, b));
    expect((await entries(a)).sort()).toEqual([
      ["events.approve-suggestion", w.editor.id],
      ["events.create", w.suggester.id],
    ]);
    expect((await entries(b)).sort()).toEqual([
      ["events.create", w.suggester.id],
      ["events.decline-suggestion", w.allEditor.id],
    ]);
  });
});
