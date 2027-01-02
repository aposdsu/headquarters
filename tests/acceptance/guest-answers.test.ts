// Acceptance tests for reading guests' answers from Google, server side:
// Vitest + PGlite, with the fake Google calendar API (fake-google-calendar-api.ts)
// at the fetch edge. No real Google. Adding, removing and answering for guests,
// and what HQ writes to Google, are in guests.test.ts.
//
// The interface these tests build to (written before any code):
//   server/guest-answers.ts
//     readGuestAnswers(db, eventId, deps?)   reads the Google event's attendees as
//         the calendar account and saves them; `deps` is GoogleDeps ({ fetch, sleep,
//         env, timeoutMs, retries }). Throws when Google fails, leaving everything
//         as it was
//     guestAnswersHandlers(deps?)            carries the job kind "guest-answers",
//         payload { eventId }
//     readUpcomingGuestAnswers(deps?)        a daily task,
//         ({ db, qstash }) => Promise<void>
//     The handler and the daily task are registered through one file in
//     server/jobs/work/, so `handlers["guest-answers"]` and `dailyTasks` in
//     server/jobs/handlers.ts include them.
//   server/actions/guest-answers.ts
//     refreshGuestAnswers(db, actor, { eventId }, deps?)   what the event page calls
//         after it renders, for anyone who can see the event (`canSeeEvent`), not
//         only its organisers. Behind the "guests" switch (off: "not-found").
//         Nobody signed in: "not-signed-in"; an event that doesn't exist or that
//         they can't see: "not-found". Otherwise
//         { ok: true, data: { status, changed } }, status being
//           "read"
//           "fresh"    last read under 10 minutes ago: no call to Google
//           "none"     nothing to read (no guest with an email, no Google copy,
//                      a cancelled or closed event)
//           "failed"   Google down or slow: it does not throw, and answers and
//                      read times stay as they were
//         `changed` is whether any answer changed. It makes one try, with no
//         retries, since a page is waiting. One audit entry named
//         "events.refresh-guest-answers" by that member only when an answer
//         changed, never holding a guest's email; none otherwise.
//   Saving: accepted / declined / tentative / needsAction become
//     yes / no / maybe / needs-action; addresses match in any case;
//     `event_guests.answer_read_at` is set for the guests read and
//     `events.guest_answers_read_at` for the event. A guest by name only, or not on
//     Google's copy yet, is untouched. An answer an organiser just changed in HQ
//     that hasn't reached Google yet (its "google-event-attendees" outbox row is
//     still pending) is not overwritten, including one changed while Google was
//     being read, so no transaction is held open across the call to Google. A
//     guest who now says No frees the spot, which goes to the next member on the
//     waiting list as it does for `setGuestAnswer`.
//   server/events.ts      getEvent(db, id) gains `guestAnswersReadAt: Date | null`
//   Lock job: createEvent and updateEvent make or move the `scheduled_job` with key
//     "guest-answers:<eventId>:lock", kind "guest-answers", in the last 15-minute
//     slot strictly before `signUpsLockAt`. Removing the lock time removes the job;
//     no lock time, no job. Moving the lock later after the job already ran makes it
//     run again. Every date of a repeating event gets its own. None is made while
//     the "guests" switch is off.
//   Closing: getClosingList(db, access, eventId) reads the answers before it
//     returns, only for someone who can close the event and only while it isn't
//     closed yet; if Google fails it still returns the list.
//   Daily sweep: events not cancelled that haven't ended and start within 14 days
//     have their answers read; an event with no guest with an email makes no Google
//     read of its own.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeCalendarApi,
  type FakeCalendarApi,
} from "./fake-google-calendar-api.ts";
import { createFakeQstash } from "./fake-qstash.ts";
import { accountSetting } from "../support/google-accounts.ts";
import { letMemberSuggestOn } from "./suggester-db-helpers.ts";

// Each test starts a PGlite database and a Google calendar before it begins.
vi.setConfig({ testTimeout: 120_000 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier.slice("@root/".length));
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

// Pinned inside the term and before the events, so the tests don't depend on
// today's date. The chapter's time zone is left at UTC, so an event's written
// times are the instants below.
const PINNED = new Date("2027-02-10T20:00:00Z");
const hyphenless = (id: string) => id.replaceAll("-", "");
const messages = (r: unknown) => JSON.stringify(r);
const UNKNOWN_ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
const SAM = "sam@example.com";
const ALEX = "alex@example.com";
const noWait = { sleep: async () => {} };

async function world({ waitingListOn = false } = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    GOOGLE_MEMBERS_CLIENT_ID: "members-client-id",
    GOOGLE_MEMBERS_CLIENT_SECRET: "members-client-secret",
    BETTER_AUTH_SECRET: "test-secret-for-guests-0123456789abcdef0123456789",
    BETTER_AUTH_URL: "https://hq.example.test",
    ...accountSetting(
      "calendar",
      "calendar@example.test",
      "calendar-refresh-token",
    ),
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
  vi.stubGlobal("fetch", api.fetch);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  for (const name of [
    "requirements",
    "events",
    "month-calendar",
    "google-calendars",
    "guests",
    ...(waitingListOn ? ["waiting-list"] : []),
  ]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  const clearSwitches = async () =>
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  await clearSwitches();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const guestActions = await load("@root/server/actions/guests.ts");
  const { getEvent } = await load("@root/server/events.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");

  const setter = await grantedOnly("set-requirements");
  const service = (
    await reqActions.createRequirement(
      db,
      { memberId: setter.id },
      { name: "Service", kind: "hours" },
    )
  ).data.id as string;
  const organiser = await member();
  const chair = await member();
  // Sees the events but runs none of them.
  const outsider = await member();
  const creator = await grantedOnly("edit-all-calendars");
  const as = (who: { id: string }) => ({ memberId: who.id });

  const eventInput = (over: Row = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    organiserId: organiser.id,
    chairIds: [chair.id],
    ...over,
  });
  const makeEvent = async (over: Row = {}) => {
    const r = await evActions.createEvent(db, as(creator), eventInput(over));
    expect(r.ok, messages(r)).toBe(true);
    return r.data.id as string;
  };
  const updateEvent = async (id: string, over: Row = {}) => {
    const r = await evActions.updateEvent(db, as(creator), {
      ...eventInput(over),
      id,
    });
    expect(r.ok, messages(r)).toBe(true);
  };
  const eventId = await makeEvent();

  /** What QStash's delivery does: carry out due jobs and pending outbox rows. */
  const deliver = async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    return outbox.processOutbox(db, handlers);
  };

  const get = async (id = eventId) => (await getEvent(db, id)) as Row;
  const guestNamed = async (name: string, id = eventId) =>
    ((await get(id)).guests as Row[]).find((g) => g.name === name)!;
  /** Each guest's answer in HQ, by name. */
  const answers = async (id = eventId) =>
    Object.fromEntries(
      ((await get(id)).guests as Row[]).map((g) => [g.name, g.answer]),
    );
  const add = async (name: string, email?: string, id = eventId) => {
    const r = await guestActions.addGuest(db, as(organiser), {
      eventId: id,
      name,
      ...(email ? { email } : {}),
    });
    expect(r.ok, messages(r)).toBe(true);
  };
  const setAnswer = async (name: string, answer: string, id = eventId) => {
    const r = await guestActions.setGuestAnswer(db, as(organiser), {
      guestId: (await guestNamed(name, id)).id,
      answer,
    });
    expect(r.ok, messages(r)).toBe(true);
  };
  /** A guest answers the invitation in Google; HQ is not told. */
  const answersInGoogle = (email: string, status: string, id = eventId) =>
    api.guestAnswers(hyphenless(id), email, status);
  /** An event in Google with Sam invited, who has since accepted there. */
  const samAccepted = async (over: Row = {}) => {
    const id = await makeEvent(over);
    await add("Sam Rivera", SAM, id);
    await deliver();
    answersInGoogle(SAM, "accepted", id);
    return id;
  };

  /** Every call to Google so far, the token calls included. */
  const googleCalls = () => api.calls.length;
  const calendarCalls = () =>
    api.calls.filter((c) => c.path !== "/token").length;
  const callsAbout = (id: string) =>
    api.calls.filter((c) => c.path.includes(hyphenless(id))).length;

  const refresh = async (
    who: { id: string } | null = outsider,
    id = eventId,
  ) => {
    const { refreshGuestAnswers } = await load(
      "@root/server/actions/guest-answers.ts",
    );
    return refreshGuestAnswers(db, who && as(who), { eventId: id }, noWait);
  };
  const readAnswers = async (id = eventId, deps: Row = noWait) => {
    const { readGuestAnswers } = await load("@root/server/guest-answers.ts");
    return readGuestAnswers(db, id, deps);
  };
  const upcoming = async () => {
    const { readUpcomingGuestAnswers } = await load(
      "@root/server/guest-answers.ts",
    );
    await readUpcomingGuestAnswers(noWait)({ db, qstash: createFakeQstash() });
  };
  const closingList = async (who: { id: string }, id = eventId) => {
    const { getClosingList } = await load("@root/server/closing.ts");
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    return getClosingList(db, await loadAccess(db, who.id), id);
  };

  const jobs = async () =>
    ((await db.select().from(s.scheduledJob)) as Row[]).filter(
      (j) => j.kind === "guest-answers",
    );
  const lockJob = async (id = eventId) =>
    (await jobs()).find((j) => j.key === `guest-answers:${id}:lock`);
  const audit = async () =>
    ((await db.select().from(s.auditLog)) as Row[]).filter(
      (r) => r.action === "events.refresh-guest-answers",
    );
  const readAt = async (name: string) =>
    ((await db.select().from(s.eventGuests)) as Row[]).find(
      (g) => g.name === name,
    )!.answerReadAt;
  const switchGuestsOff = async () => {
    await db
      .update(s.featureSwitches)
      .set({ state: "off" })
      .where(eq(s.featureSwitches.name, "guests"));
    await clearSwitches();
  };

  // The event is in Google before a test adds guests.
  await deliver();
  expect(
    api.find(hyphenless(eventId)),
    "the event should be in Google first",
  ).not.toBeNull();

  return {
    db,
    term,
    s,
    api,
    evActions,
    eventId,
    organiser,
    chair,
    outsider,
    member,
    grantedOnly,
    service,
    insert,
    as,
    makeEvent,
    updateEvent,
    deliver,
    get,
    answers,
    add,
    setAnswer,
    answersInGoogle,
    samAccepted,
    googleCalls,
    calendarCalls,
    callsAbout,
    refresh,
    readAnswers,
    upcoming,
    closingList,
    jobs,
    lockJob,
    audit,
    readAt,
    switchGuestsOff,
    at: (iso: string) => clock.pinClock(new Date(iso)),
    /** Minutes after the pinned start. */
    tick: (minutes: number) =>
      clock.pinClock(new Date(PINNED.getTime() + minutes * 60_000)),
  };
}
type World = Awaited<ReturnType<typeof world>>;

const wasRead = (changed: boolean) => ({
  ok: true,
  data: { status: "read", changed },
});
const outcome = (status: string) => ({
  ok: true,
  data: { status, changed: false },
});

/** Sam and Alex are guests of the event and in Google, neither has answered. */
async function invited(w: World) {
  await w.add("Sam Rivera", SAM);
  await w.add("Alex Chen", ALEX);
  await w.deliver();
}

describe("Opening an event", () => {
  it("Confirm a guest who answered Yes in Google shows Yes once any member who can see the event opens it, with when it was read", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "accepted");

    expect(await w.refresh(w.outsider)).toEqual(wasRead(true));
    expect(await w.answers()).toEqual({
      "Sam Rivera": "yes",
      "Alex Chen": "needs-action",
    });
    expect((await w.get()).guestAnswersReadAt).toEqual(PINNED);
    expect(await w.readAt("Sam Rivera")).toEqual(PINNED);
    expect(await w.readAt("Alex Chen")).toEqual(PINNED);
  });

  it("Confirm Yes, No, Maybe and no answer in Google are each saved as such, whatever case Google keeps the address in", async () => {
    const w = await world();
    const people: [string, string, string, string][] = [
      ["Sam Rivera", SAM, "accepted", "yes"],
      ["Alex Chen", ALEX, "declined", "no"],
      ["Jo Park", "jo@example.com", "tentative", "maybe"],
      ["Kim Lee", "kim@example.com", "needsAction", "needs-action"],
    ];
    for (const [name, email] of people) await w.add(name, email);
    // HQ holds Yes for Kim, and Google then has no answer.
    await w.setAnswer("Kim Lee", "yes");
    await w.deliver();
    w.api.edit(hyphenless(w.eventId), {
      attendees: people.map(([, email, status]) => ({
        email: email.toUpperCase(),
        responseStatus: status,
      })),
    });

    expect(await w.refresh()).toEqual(wasRead(true));
    expect(await w.answers()).toEqual(
      Object.fromEntries(people.map(([name, , , answer]) => [name, answer])),
    );
  });

  it("Confirm a guest by name only, and one not yet on Google's copy, are left as they are", async () => {
    const w = await world();
    await w.add("Sam Rivera", SAM);
    await w.add("No Email");
    await w.setAnswer("No Email", "yes");
    await w.deliver();
    w.answersInGoogle(SAM, "accepted");
    await w.add("Alex Chen", ALEX); // not delivered yet

    expect(await w.refresh()).toEqual(wasRead(true));
    expect(await w.answers()).toEqual({
      "Sam Rivera": "yes",
      "No Email": "yes",
      "Alex Chen": "needs-action",
    });
    expect(await w.readAt("No Email")).toBeNull();
    expect(await w.readAt("Alex Chen")).toBeNull();
  });

  it("Confirm answers read under 10 minutes ago are not read again, and at 10 minutes they are", async () => {
    const w = await world();
    await invited(w);
    expect(await w.refresh()).toEqual(wasRead(false));

    w.answersInGoogle(SAM, "accepted");
    w.tick(9);
    const calls = w.googleCalls();
    expect(await w.refresh()).toEqual(outcome("fresh"));
    expect(w.googleCalls()).toBe(calls);
    expect((await w.answers())["Sam Rivera"]).toBe("needs-action");

    w.tick(10);
    expect(await w.refresh()).toEqual(wasRead(true));
    expect((await w.answers())["Sam Rivera"]).toBe("yes");
  });

  it("Confirm one audit entry names the member only when an answer changed, and never holds a guest's email", async () => {
    const w = await world();
    await invited(w);
    expect(await w.refresh()).toEqual(wasRead(false));
    expect(await w.audit()).toHaveLength(0);

    w.answersInGoogle(SAM, "accepted");
    w.answersInGoogle(ALEX, "declined");
    w.tick(11);
    expect(await w.refresh(w.outsider)).toEqual(wasRead(true));
    const entries = await w.audit();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.actorMemberId).toBe(w.outsider.id);
    expect(messages(entries).toLowerCase()).not.toContain("@example.com");

    w.tick(22);
    expect(await w.refresh()).toEqual(wasRead(false));
    expect(await w.audit()).toHaveLength(1);
  });

  it("Confirm nothing is read for an event with no guest with an email, no Google copy, or that is cancelled or closed", async () => {
    const w = await world();
    const nameOnly = await w.makeEvent({ title: "Name only" });
    await w.add("No Email", undefined, nameOnly);
    await w.deliver();
    const cancelled = await w.samAccepted({ title: "Cancelled" });
    const closed = await w.samAccepted({ title: "Closed" });
    await w.db
      .update(w.s.events)
      .set({ cancelledAt: PINNED })
      .where(eq(w.s.events.id, cancelled));
    await w.db
      .update(w.s.events)
      .set({ closedAt: PINNED, closedByMemberId: w.organiser.id })
      .where(eq(w.s.events.id, closed));
    const notInGoogle = await w.makeEvent({ title: "Not in Google yet" });
    await w.add("Sam Rivera", SAM, notInGoogle);

    const calls = w.googleCalls();
    for (const id of [w.eventId, nameOnly, cancelled, closed, notInGoogle]) {
      expect(await w.refresh(w.organiser, id), id).toEqual(outcome("none"));
    }
    expect(w.googleCalls()).toBe(calls);
    expect(await w.audit()).toHaveLength(0);
  });

  it("Confirm nobody signed in, an unknown event and a member who can't see the event are refused without asking Google", async () => {
    const w = await world();
    // None of these members has an account type, so naming one leaves them out.
    const type = await w.insert(w.s.accountTypes, { name: "Active" });
    const hidden = await w.samAccepted({
      title: "One account type only",
      whoCanSee: {
        accountTypeIds: [type.id],
        groupIds: [],
        positionIds: [],
      },
    });
    const calls = w.googleCalls();

    expect(await w.refresh(null, hidden)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.refresh(w.outsider, UNKNOWN_ID)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.refresh(w.outsider, hidden)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(w.googleCalls()).toBe(calls);
    expect((await w.answers(hidden))["Sam Rivera"]).toBe("needs-action");
    // The organiser can see it, so the refusal was about who asked.
    expect(await w.refresh(w.organiser, hidden)).toEqual(wasRead(true));
  });
});

describe("Google down", () => {
  it.each([
    ["answers 503", 503],
    ["is too slow", "timeout"],
  ] as const)(
    "Confirm when Google %s as an event opens, one try is made and the last answers stay with when they were read",
    async (_name, failure) => {
      const w = await world();
      await invited(w);
      w.answersInGoogle(SAM, "accepted");
      expect(await w.refresh()).toEqual(wasRead(true));

      w.answersInGoogle(SAM, "declined");
      w.tick(11);
      w.api.down(failure);
      const calls = w.calendarCalls();
      expect(await w.refresh()).toEqual(outcome("failed"));
      expect(w.calendarCalls()).toBe(calls + 1);
      expect((await w.answers())["Sam Rivera"]).toBe("yes");
      expect((await w.get()).guestAnswersReadAt).toEqual(PINNED);
      expect(await w.readAt("Sam Rivera")).toEqual(PINNED);
      expect(await w.audit()).toHaveLength(1);

      // A failed read doesn't count as a fresh one.
      w.api.down(null);
      expect(await w.refresh()).toEqual(wasRead(true));
      expect((await w.answers())["Sam Rivera"]).toBe("no");
    },
  );

  it("Confirm the plain read throws when Google fails and leaves answers and read times as they were", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "accepted");
    w.api.down(503);

    await expect(w.readAnswers()).rejects.toThrow(/503/);
    expect((await w.answers())["Sam Rivera"]).toBe("needs-action");
    expect((await w.get()).guestAnswersReadAt).toBeNull();
    expect(await w.readAt("Sam Rivera")).toBeNull();
  });
});

describe("An answer changed in HQ", () => {
  it("Confirm an answer an organiser changed that hasn't reached Google is not overwritten, while other guests' answers are read", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "declined");
    w.answersInGoogle(ALEX, "accepted");
    await w.setAnswer("Sam Rivera", "yes"); // not delivered yet

    await w.readAnswers();
    expect(await w.answers()).toEqual({
      "Sam Rivera": "yes",
      "Alex Chen": "yes",
    });

    // Once it has reached Google, what the guest answers there counts again.
    await w.deliver();
    w.answersInGoogle(SAM, "tentative");
    await w.readAnswers();
    expect((await w.answers())["Sam Rivera"]).toBe("maybe");
  });

  it("Confirm an answer an organiser changes while Google is being read is not overwritten by the older one", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "declined");
    let changed = false;
    const slowGoogle = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const response = await w.api.fetch(input, init);
      const url = String(input instanceof Request ? input.url : input);
      if (!changed && url.includes("/calendar/v3/")) {
        changed = true;
        await w.setAnswer("Sam Rivera", "yes");
      }
      return response;
    }) as typeof fetch;

    await w.readAnswers(w.eventId, { ...noWait, fetch: slowGoogle });
    expect(changed, "Google was read through the given fetch").toBe(true);
    expect((await w.answers())["Sam Rivera"]).toBe("yes");
  });
});

describe("Spots", () => {
  it("Confirm a guest who answered No in Google no longer counts toward the limit", async () => {
    const w = await world();
    await invited(w);
    expect((await w.get()).spotsTaken).toBe(2);

    w.answersInGoogle(SAM, "declined");
    await w.refresh();
    expect((await w.get()).spotsTaken).toBe(1);
  });

  it("Confirm the spot a guest frees by answering No in Google goes to the member waiting", async () => {
    const w = await world({ waitingListOn: true });
    const id = await w.makeEvent({ title: "Small event", attendanceLimit: 1 });
    await w.add("Sam Rivera", SAM, id);
    await w.deliver();
    const waiter = await w.member();
    const joined = await w.evActions.joinWaitlist(w.db, w.as(waiter), {
      eventId: id,
      askFirst: false,
    });
    expect(joined.ok, messages(joined)).toBe(true);
    w.answersInGoogle(SAM, "declined", id);

    await w.readAnswers(id);
    expect((await w.get(id)).signedUpIds).toEqual([waiter.id]);
    expect((await w.get(id)).spotsTaken).toBe(1);
  });
});

describe("Before sign-ups lock", () => {
  const LOCK = "2027-03-01T15:00";

  it("Confirm the job in the slot before sign-ups lock reads the guests' answers", async () => {
    const w = await world();
    const id = await w.samAccepted({ title: "Locks", signUpsLock: LOCK });
    expect(await w.lockJob(id)).toMatchObject({
      payload: { eventId: id },
      runAt: new Date("2027-03-01T14:45:00Z"),
    });

    w.at("2027-03-01T14:30:00Z");
    await w.deliver();
    expect((await w.answers(id))["Sam Rivera"]).toBe("needs-action");

    w.at("2027-03-01T14:45:00Z");
    await w.deliver();
    expect((await w.answers(id))["Sam Rivera"]).toBe("yes");
    expect((await w.get(id)).guestAnswersReadAt).toEqual(
      new Date("2027-03-01T14:45:00Z"),
    );
  });

  it("Confirm the job follows the lock time: the last slot strictly before it, moved with it, gone without it, and none without one", async () => {
    const w = await world();
    expect(await w.jobs()).toEqual([]);
    const id = await w.makeEvent({
      title: "Locks",
      signUpsLock: "2027-03-01T15:10",
    });
    expect((await w.lockJob(id))?.runAt).toEqual(
      new Date("2027-03-01T15:00:00Z"),
    );

    await w.updateEvent(id, {
      title: "Locks",
      signUpsLock: "2027-03-01T17:00",
    });
    expect((await w.lockJob(id))?.runAt).toEqual(
      new Date("2027-03-01T16:45:00Z"),
    );
    expect(await w.jobs()).toHaveLength(1);

    await w.updateEvent(id, { title: "Locks", signUpsLock: null });
    expect(await w.jobs()).toEqual([]);

    // Adding a lock time to an event that had none makes one.
    await w.updateEvent(w.eventId, { signUpsLock: LOCK });
    expect((await w.lockJob())?.runAt).toEqual(
      new Date("2027-03-01T14:45:00Z"),
    );
  });

  it("Confirm moving the lock later after the job already ran reads the answers again before the new time", async () => {
    const w = await world();
    const id = await w.samAccepted({ title: "Locks", signUpsLock: LOCK });
    w.at("2027-03-01T14:45:00Z");
    await w.deliver();
    expect((await w.answers(id))["Sam Rivera"]).toBe("yes");

    await w.updateEvent(id, {
      title: "Locks",
      signUpsLock: "2027-03-02T10:00",
    });
    await w.deliver();
    w.answersInGoogle(SAM, "declined", id);
    w.at("2027-03-02T09:45:00Z");
    await w.deliver();
    expect((await w.answers(id))["Sam Rivera"]).toBe("no");
  });

  it("Confirm every date of a repeating event gets its own job, which moves with its date's lock time", async () => {
    const w = await world();
    const first = await w.makeEvent({
      title: "Weekly",
      signUpsLock: LOCK,
      repeat: {
        every: 1,
        unit: "week",
        days: ["TU"],
        ends: { on: "2027-03-16" },
      },
    });
    const check = async () => {
      const dates = ((await w.db.select().from(w.s.events)) as Row[]).filter(
        (e) => e.title === "Weekly",
      );
      expect(dates).toHaveLength(3);
      expect(await w.jobs()).toHaveLength(3);
      for (const date of dates) {
        expect((await w.lockJob(date.id))?.runAt).toEqual(
          new Date(date.signUpsLockAt.getTime() - 15 * 60_000),
        );
      }
    };
    await check();

    await w.updateEvent(first, {
      title: "Weekly",
      signUpsLock: "2027-03-01T12:00",
      applyTo: "all",
    });
    await check();
    expect((await w.lockJob(first))?.runAt).toEqual(
      new Date("2027-03-01T11:45:00Z"),
    );
  });

  it("Confirm an approved suggestion gets the job before sign-ups lock for each of its dates, and one waiting or declined gets none", async () => {
    const w = await world();
    const suggester = await w.member();
    await letMemberSuggestOn(
      w.db,
      { memberId: suggester.id, termId: w.term.id },
      (await w.db.select({ id: w.s.calendars.id }).from(w.s.calendars)).map(
        (c: { id: string }) => c.id,
      ),
    );
    const editor = await w.grantedOnly("edit-all-calendars");
    const suggest = async (title: string, over: Row = {}) => {
      const r = await w.evActions.createEvent(w.db, w.as(suggester), {
        title,
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId: w.service, credit: "2h" }],
        signUpsLock: LOCK,
        ...over,
      });
      expect(r.ok, messages(r)).toBe(true);
      return r.data.id as string;
    };
    const approved = await suggest("Movie night", {
      repeat: {
        every: 1,
        unit: "week",
        days: ["TU"],
        ends: { on: "2027-03-16" },
      },
    });
    const declined = await suggest("Karaoke");
    expect(await w.jobs()).toEqual([]);

    const no = await w.evActions.declineSuggestion(w.db, w.as(editor), {
      eventId: declined,
    });
    expect(no.ok, messages(no)).toBe(true);
    expect(await w.jobs()).toEqual([]);

    const yes = await w.evActions.approveSuggestion(w.db, w.as(editor), {
      eventId: approved,
    });
    expect(yes.ok, messages(yes)).toBe(true);
    const dates = ((await w.db.select().from(w.s.events)) as Row[]).filter(
      (e) => e.title === "Movie night",
    );
    expect(dates).toHaveLength(3);
    expect(await w.jobs()).toHaveLength(3);
    for (const date of dates) {
      expect(await w.lockJob(date.id)).toMatchObject({
        payload: { eventId: date.id },
        runAt: new Date(date.signUpsLockAt.getTime() - 15 * 60_000),
      });
    }
  });
});

describe("Before closing", () => {
  const AFTER = "2027-03-02T18:00:00Z";

  it("Confirm opening closing reads the guests' answers before the list is returned", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "accepted");
    w.at(AFTER);

    expect(await w.closingList(w.chair)).toMatchObject({ canClose: true });
    expect((await w.answers())["Sam Rivera"]).toBe("yes");
    expect((await w.get()).guestAnswersReadAt).toEqual(new Date(AFTER));
  });

  it("Confirm closing still opens when Google is down, with the last answers", async () => {
    const w = await world();
    await invited(w);
    await w.refresh();
    w.answersInGoogle(SAM, "accepted");
    w.at(AFTER);
    w.api.down(503);
    const calls = w.calendarCalls();

    expect(await w.closingList(w.organiser)).toMatchObject({ canClose: true });
    expect(w.calendarCalls()).toBeGreaterThan(calls);
    expect((await w.answers())["Sam Rivera"]).toBe("needs-action");
    expect((await w.get()).guestAnswersReadAt).toEqual(PINNED);
  });

  it("Confirm Google is not asked for someone who can't close the event, nor once it is closed", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "accepted");
    w.at(AFTER);
    const calls = w.googleCalls();

    expect(await w.closingList(w.outsider)).toBe("forbidden");
    expect(w.googleCalls()).toBe(calls);
    expect((await w.get()).guestAnswersReadAt).toBeNull();

    await w.db
      .update(w.s.events)
      .set({ closedAt: new Date(AFTER), closedByMemberId: w.chair.id })
      .where(eq(w.s.events.id, w.eventId));
    expect(await w.closingList(w.organiser)).toMatchObject({ canClose: true });
    expect(w.googleCalls()).toBe(calls);
  });
});

describe("The daily sweep", () => {
  // The clock is pinned at 10 February, 8 pm.
  const on = (day: string, title: string) => ({
    title,
    starts: `2027-02-${day}T14:00`,
    ends: `2027-02-${day}T16:00`,
  });

  it("Confirm the daily sweep reads the events of the next two weeks, one under way included, and no other", async () => {
    const w = await world();
    const soon = await w.samAccepted(on("12", "In two days"));
    const last = await w.samAccepted(on("23", "In thirteen days"));
    const underway = await w.samAccepted({
      title: "Under way",
      starts: "2027-02-10T18:00",
      ends: "2027-02-10T23:00",
    });
    const tooFar = await w.samAccepted(on("25", "In fifteen days"));
    const ended = await w.samAccepted(on("09", "Ended yesterday"));
    const cancelled = await w.samAccepted(on("13", "Cancelled"));
    await w.db
      .update(w.s.events)
      .set({ cancelledAt: PINNED })
      .where(eq(w.s.events.id, cancelled));
    const skipped = [tooFar, ended, cancelled];
    const before = skipped.map((id) => w.callsAbout(id));

    await w.upcoming();
    for (const id of [soon, last, underway]) {
      expect((await w.answers(id))["Sam Rivera"], id).toBe("yes");
    }
    for (const id of skipped) {
      expect((await w.answers(id))["Sam Rivera"], id).toBe("needs-action");
    }
    expect(skipped.map((id) => w.callsAbout(id))).toEqual(before);
  });

  it("Confirm an event with no guest with an email makes no Google read in the daily sweep", async () => {
    const w = await world();
    const nameOnly = await w.makeEvent(on("12", "Name only"));
    await w.add("No Email", undefined, nameOnly);
    await w.makeEvent(on("13", "No guests"));
    await w.deliver();
    const calls = w.googleCalls();

    await w.upcoming();
    expect(w.googleCalls()).toBe(calls);
  });

  it("Confirm the whole daily sweep brings an upcoming guest's answer into HQ", async () => {
    const w = await world();
    const id = await w.samAccepted(on("12", "In two days"));
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    for (const task of dailyTasks)
      await task({ db: w.db, qstash: createFakeQstash() }).catch(() => {});
    expect((await w.answers(id))["Sam Rivera"]).toBe("yes");
  });
});

describe("The guests switch off", () => {
  it("Confirm with the guests switch off, opening, the lock job, closing and the daily sweep read nothing, and no new lock job is made", async () => {
    const w = await world();
    const id = await w.samAccepted({
      title: "Locks",
      starts: "2027-02-20T14:00",
      ends: "2027-02-20T16:00",
      signUpsLock: "2027-02-19T15:00",
    });
    expect(await w.lockJob(id)).toBeDefined();
    await w.switchGuestsOff();
    const before = w.callsAbout(id);

    expect(await w.refresh(w.organiser, id)).toEqual({
      ok: false,
      error: "not-found",
    });
    await w.upcoming();
    await w.closingList(w.organiser, id);
    expect(w.callsAbout(id)).toBe(before);

    w.at("2027-02-19T14:45:00Z");
    await w.deliver();
    expect(w.callsAbout(id)).toBe(before);
    expect((await w.answers(id))["Sam Rivera"]).toBe("needs-action");

    const later = await w.makeEvent({
      title: "Made while off",
      signUpsLock: "2027-03-01T15:00",
    });
    expect(await w.lockJob(later)).toBeUndefined();
  });
});
