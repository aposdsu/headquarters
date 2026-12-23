// Acceptance tests for guests added by whoever can edit an event, server side:
// Vitest + PGlite, with the fake Google calendar API (fake-google-calendar-api.ts)
// at the fetch edge for what reaches Google. The screens are in guests.spec.ts;
// with every switch off, the pages are in guests.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts      a "guests" entry with no pages (paths []): its parts are
//                                a dialog over the event page and a menu on each guest
//   server/actions/guests.ts     (feature switch "guests"; each action runs for whoever
//                                `canEditEvent` allows for the event the guest is on,
//                                checked in `run`, so a signed-in member who can't is
//                                refused "forbidden"; nobody signed in is "not-signed-in")
//     addGuest(db, actor, { eventId, id?, name, email? })   name 1 to 200 characters;
//         `id` is the idempotency key: sending it again makes no second guest and is not
//         an error. Refused "invalid-input" when the event is full (members signed up
//         plus guests whose answer isn't "no", against the attendance limit) or the
//         event already has a guest with that email in any case; "not-found" for an
//         event that doesn't exist
//     removeGuest(db, actor, { guestId })                    "not-found" for an unknown guest
//     setGuestAnswer(db, actor, { guestId, answer })         answer is "needs-action" |
//         "yes" | "no" | "maybe"; anything else is "invalid-input"
//     Every action answers { ok: true, data } or { ok: false, error }, writes one audit
//     entry named "events.add-guest", "events.remove-guest" or "events.set-guest-answer"
//     (never holding the guest's email), and changes nothing when it refuses.
//   server/events.ts             getEvent(db, id) gains `guests: { id, name, email | null,
//                                answer }[]` in the order they were added, and `spotsTaken`
//                                counts the members signed up (not cancelled) plus the
//                                guests whose answer isn't "no"; `signedUpIds` and `signUps`
//                                stay members only
//   server/google/calendar-sync.ts  googleCalendarHandlers() carries a "google-event-attendees"
//                                kind that writes the event as the ordinary event sync does.
//                                Every write of an event to Google (the "google-event" kind,
//                                this one and the daily check) sends the guests that have an
//                                email as `attendees` ({ email, displayName: the name,
//                                responseStatus: needsAction | accepted | declined | tentative })
//                                and asks for sendUpdates=all, so a guest is emailed Google's
//                                invitation when they first appear on a write. Adding a guest
//                                with an email, removing one that has an email and changing the
//                                answer of one that has an email each queue one such row; nothing
//                                about a guest with no email reaches Google, so those queue
//                                none. The row's payload is { eventId } for an add and a removal,
//                                and { eventId, guestId } (the guest whose answer changed) for an
//                                answer change.
//
//   A guest's answer in Google is their real answer (they answer the invitation there, and HQ
//   does not read answers back), so a write never overwrites one. Before it writes, the sync
//   reads Google's current copy of the event (nothing to keep when it isn't there), and for a
//   guest with an email who is already an attendee on that copy it sends the `responseStatus`
//   Google holds. HQ's own answer goes out for a guest who is new on Google's copy, and for the
//   guest whose answer an organiser just changed in HQ (the row's `guestId`), as accepted,
//   tentative, declined or needsAction.
//
// A guest who isn't answering No holds a spot, so removing one, or a guest answering No,
// opens it for the next member on the event's waiting list (with the "waiting-list" switch
// on), who is then on the sign-up list and off the waiting list. Removing a guest who had
// already said No opens nothing.
//
// Closing an event is not built yet, so what stops a guest earning credit is tested
// where it can be: a guest is never a member, never on the lists closing reads
// (`signedUpIds`, `signUps`), and adding one writes no sign-up, member or credit.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowMoving,
  createFakeCalendarApi,
  type FakeCalendarApi,
} from "./fake-google-calendar-api.ts";
import { createFakeQstash } from "./fake-qstash.ts";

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

// Pinned inside the term and before the event, so the tests don't depend on today's date.
const PINNED = new Date("2027-02-10T20:00:00Z");
const CALENDAR_REFRESH = "calendar-refresh-token";
const hyphenless = (id: string) => id.replaceAll("-", "");
const messages = (r: unknown) => JSON.stringify(r);

async function world({ guestsOn = true, waitingListOn = false } = {}) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    GOOGLE_MEMBERS_CLIENT_ID: "members-client-id",
    GOOGLE_MEMBERS_CLIENT_SECRET: "members-client-secret",
    BETTER_AUTH_SECRET: "test-secret-for-guests-0123456789abcdef0123456789",
    BETTER_AUTH_URL: "https://hq.example.test",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
  allowMoving(api);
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
  ]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  await insert(s.featureSwitches, {
    name: "guests",
    state: guestsOn ? "everyone" : "off",
  });
  if (waitingListOn) {
    await insert(s.featureSwitches, {
      name: "waiting-list",
      state: "everyone",
    });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const tokens = await load("@root/server/google/tokens.ts");
  await tokens.saveGoogleConnection(
    db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: CALENDAR_REFRESH,
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );

  const reqActions = await load("@root/server/actions/requirements.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const actions = await load("@root/server/actions/guests.ts");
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
  // Whoever can edit the event: its organiser and its chair, who hold nothing
  // else. A creator who isn't either of them makes the events.
  const organiser = await member();
  const chair = await member();
  const outsider = await member();
  const creator = await grantedOnly("edit-all-calendars");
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
    const r = await evActions.createEvent(
      db,
      { memberId: creator.id },
      eventInput(over),
    );
    expect(r.ok, messages(r)).toBe(true);
    return r.data.id as string;
  };
  const eventId = await makeEvent();

  const get = async (id = eventId) => (await getEvent(db, id)) as Row;
  const guestsOf = async (id = eventId) => (await get(id)).guests as Row[];
  // The clock is pinned, so guests added in one test share a time: they are
  // found by name, and a test that needs their order moves the clock.
  const guestNamed = async (name: string, id = eventId) =>
    (await guestsOf(id)).find((g) => g.name === name)!;
  const tick = (minutes: number) =>
    load("@root/server/clock.ts").then((c) =>
      c.pinClock(new Date(PINNED.getTime() + minutes * 60_000)),
    );
  const as = (who: { id: string }) => ({ memberId: who.id });
  const add = (who: { id: string }, extra: Row = {}, id = eventId) =>
    actions.addGuest(db, as(who), {
      eventId: id,
      name: "Sam Rivera",
      ...extra,
    });
  const answer = (who: { id: string }, guestId: string, value: string) =>
    actions.setGuestAnswer(db, as(who), { guestId, answer: value });
  const remove = (who: { id: string }, guestId: string) =>
    actions.removeGuest(db, as(who), { guestId });
  const signUps = async (count: number, id = eventId) => {
    const people: { id: string }[] = [];
    for (let i = 0; i < count; i++) {
      const m = await member();
      const r = await evActions.signUpForEvent(db, as(m), { id });
      expect(r.ok, messages(r)).toBe(true);
      people.push(m);
    }
    return people;
  };

  /** What QStash's delivery does: carry out every pending outbox row. */
  const deliver = async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    return outbox.processOutbox(db, handlers);
  };
  const sweep = async () => {
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    for (const task of dailyTasks)
      await task({ db, qstash: createFakeQstash() }).catch(() => {});
  };
  const outboxRows = async () => (await db.select().from(s.outbox)) as Row[];
  const attendeeRows = async () =>
    (await outboxRows()).filter((r) => r.kind === "google-event-attendees");
  /** The members waiting for a spot on the event. */
  const waitingIds = async (id = eventId) =>
    (
      (await db
        .select()
        .from(s.eventWaitlist)
        .where(eq(s.eventWaitlist.eventId, id))) as Row[]
    ).map((r) => r.memberId as string);
  const audit = async (action: string) =>
    ((await db.select().from(s.auditLog)) as Row[]).filter(
      (r) => r.action === action,
    );
  const count = async (table: unknown) =>
    ((await db.select().from(table)) as unknown[]).length;

  // The event's copy in Google, and what was last sent to write it.
  const googleId = hyphenless(eventId);
  const onGoogle = () => api.find(googleId)?.event as Row | undefined;
  const attendees = () => (onGoogle()?.attendees ?? []) as Row[];
  /** Each attendee's answer on Google's copy, by lower-case address. */
  const statuses = () =>
    Object.fromEntries(
      attendees().map((a) => [String(a.email).toLowerCase(), a.responseStatus]),
    );
  /** A guest answers the invitation in Google; HQ is not told. */
  const answersInGoogle = (email: string, status: string) =>
    api.guestAnswers(googleId, email, status);
  const writes = () =>
    api
      .changes()
      .filter(
        (c) =>
          ((c.method === "PUT" || c.method === "PATCH") &&
            c.path.endsWith(`/events/${googleId}`)) ||
          (c.method === "POST" &&
            c.path.endsWith("/events") &&
            c.body?.id === googleId),
      );
  // The event is in Google, without guests, before a test adds any.
  await deliver();
  expect(onGoogle(), "the event should be in Google first").toBeDefined();

  return {
    ...t,
    s,
    api,
    actions,
    evActions,
    eventId,
    eventInput,
    makeEvent,
    organiser,
    chair,
    outsider,
    creator,
    member,
    get,
    guestsOf,
    guestNamed,
    tick,
    as,
    add,
    answer,
    remove,
    signUps,
    deliver,
    sweep,
    outboxRows,
    attendeeRows,
    waitingIds,
    audit,
    count,
    googleId,
    onGoogle,
    attendees,
    statuses,
    answersInGoogle,
    writes,
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** Fills an event to its limit with members and guests, one spot left or none. */
async function fillTo(w: World, id: string, members: number, guests: number) {
  await w.signUps(members, id);
  for (let i = 0; i < guests; i++) {
    const r = await w.add(w.organiser, { name: `Filler ${i}` }, id);
    expect(r.ok, messages(r)).toBe(true);
  }
}

describe("Adding a guest", () => {
  it("Confirm whoever organises the event adds a guest by email, who is then on the event's list with that name and address and has not answered", async () => {
    const w = await world();
    const r = await w.add(w.organiser, { email: "sam@example.com" });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.guestsOf()).toEqual([
      expect.objectContaining({
        name: "Sam Rivera",
        email: "sam@example.com",
        answer: "needs-action",
      }),
    ]);
    expect((await w.guestsOf())[0].id).toEqual(expect.any(String));
  });

  it("Confirm a guest can be added by name only, with no email, and several guests with no email can share the event", async () => {
    const w = await world();
    for (const name of ["Sam Rivera", "Alex Chen"]) {
      const r = await w.add(w.organiser, { name });
      expect(r.ok, messages(r)).toBe(true);
    }
    expect(await w.guestsOf()).toHaveLength(2);
    for (const name of ["Sam Rivera", "Alex Chen"]) {
      expect(await w.guestNamed(name)).toMatchObject({
        email: null,
        answer: "needs-action",
      });
    }
  });

  it("Confirm the event's chair can add a guest as well, while a member who can't edit the event is refused and nobody signed in gets nothing, and neither adds a guest", async () => {
    const w = await world();
    const byChair = await w.add(w.chair, { name: "Added by the chair" });
    expect(byChair.ok, messages(byChair)).toBe(true);

    const refused = await w.add(w.outsider, { name: "Not allowed" });
    expect(refused).toEqual({ ok: false, error: "forbidden" });
    const signedOut = await w.actions.addGuest(w.db, null, {
      eventId: w.eventId,
      name: "Nobody",
    });
    expect(signedOut).toEqual({ ok: false, error: "not-signed-in" });
    expect((await w.guestsOf()).map((g) => g.name)).toEqual([
      "Added by the chair",
    ]);
    expect(await w.audit("events.add-guest")).toHaveLength(1);
  });

  it("Confirm adding a guest to an event that doesn't exist is not found, and a blank name or an address that isn't an email is refused under its field", async () => {
    const w = await world();
    const missing = await w.add(
      w.organiser,
      {},
      "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11",
    );
    expect(missing).toEqual({ ok: false, error: "not-found" });

    const blank = await w.add(w.organiser, { name: "   " });
    expect(blank.ok).toBe(false);
    expect(blank.error).toBe("invalid-input");
    expect(Object.keys(blank.fieldErrors)).toContain("name");

    const bad = await w.add(w.organiser, { email: "sam at example dot com" });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("invalid-input");
    expect(Object.keys(bad.fieldErrors)).toContain("email");
    expect(await w.guestsOf()).toEqual([]);
  });

  it("Confirm sending the same id again, as a double-submitted dialog does, makes one guest, one audit entry and one Google row, and is not an error", async () => {
    const w = await world();
    const id = "7c1f3a52-9b0e-4f57-8c52-4d0b2a1f7a99";
    const input = { id, name: "Sam Rivera", email: "sam@example.com" };
    const first = await w.add(w.organiser, input);
    const again = await w.add(w.organiser, input);
    expect(first.ok, messages(first)).toBe(true);
    expect(again.ok, messages(again)).toBe(true);
    expect(await w.guestsOf()).toEqual([
      expect.objectContaining({ id, email: "sam@example.com" }),
    ]);
    expect(await w.audit("events.add-guest")).toHaveLength(1);
    expect(await w.attendeeRows()).toHaveLength(1);
  });

  it("Confirm the same email on one event twice, in any case, is refused with the first guest kept, but the same address can be a guest of another event", async () => {
    const w = await world();
    const first = await w.add(w.organiser, { email: "sam@example.com" });
    expect(first.ok, messages(first)).toBe(true);
    const twice = await w.add(w.organiser, {
      name: "Sam again",
      email: "SAM@Example.com",
    });
    expect(twice.ok).toBe(false);
    expect(twice.error).toBe("invalid-input");
    expect(await w.guestsOf()).toEqual([
      expect.objectContaining({ name: "Sam Rivera" }),
    ]);

    const other = await w.makeEvent({ title: "Bake sale" });
    const elsewhere = await w.add(
      w.organiser,
      { email: "sam@example.com" },
      other,
    );
    expect(elsewhere.ok, messages(elsewhere)).toBe(true);
  });

  it("Confirm adding a guest writes one audit entry that never holds the email, and the other two actions write theirs", async () => {
    const w = await world();
    await w.add(w.organiser, { email: "private.address@example.com" });
    const [guest] = await w.guestsOf();
    await w.answer(w.organiser, guest.id, "yes");
    await w.remove(w.organiser, guest.id);

    expect(await w.audit("events.add-guest")).toHaveLength(1);
    expect(await w.audit("events.set-guest-answer")).toHaveLength(1);
    expect(await w.audit("events.remove-guest")).toHaveLength(1);
    for (const row of (await w.db.select().from(w.s.auditLog)) as Row[]) {
      expect(JSON.stringify(row).toLowerCase()).not.toContain(
        "private.address",
      );
    }
  });
});

describe("Spots", () => {
  it("Confirm spots taken counts the members signed up, not cancelled, and the guests who haven't answered No", async () => {
    const w = await world();
    const people = await w.signUps(3);
    await w.evActions.cancelEventSignUp(w.db, w.as(people[2]), {
      id: w.eventId,
    });
    expect((await w.get()).spotsTaken).toBe(2);

    for (const name of ["Ann", "Bo", "Cy"]) await w.add(w.organiser, { name });
    expect((await w.get()).spotsTaken).toBe(5);

    const ann = await w.guestNamed("Ann");
    const bo = await w.guestNamed("Bo");
    await w.answer(w.organiser, ann.id, "no");
    expect((await w.get()).spotsTaken).toBe(4);
    await w.answer(w.organiser, bo.id, "maybe");
    expect((await w.get()).spotsTaken).toBe(4);
    await w.answer(w.organiser, ann.id, "yes");
    expect((await w.get()).spotsTaken).toBe(5);
  });

  it("Confirm a full event refuses another guest with nothing added, then takes one once a guest has said No or been removed", async () => {
    const w = await world();
    const full = await w.makeEvent({
      title: "Small event",
      attendanceLimit: 3,
    });
    await fillTo(w, full, 2, 1);
    expect((await w.get(full)).spotsTaken).toBe(3);

    const refused = await w.add(w.organiser, { name: "One too many" }, full);
    expect(refused.ok).toBe(false);
    expect(refused.error).toBe("invalid-input");
    expect(messages(refused)).toMatch(/full|spot|limit/i);
    expect(await w.guestsOf(full)).toHaveLength(1);
    expect(await w.audit("events.add-guest")).toHaveLength(1);

    const filler = await w.guestNamed("Filler 0", full);
    await w.answer(w.organiser, filler.id, "no");
    const afterNo = await w.add(w.organiser, { name: "Fits now" }, full);
    expect(afterNo.ok, messages(afterNo)).toBe(true);

    // The guest who said No took no spot, so removing them frees none.
    const stillFull = await w.add(w.organiser, { name: "Not again" }, full);
    expect(stillFull.ok).toBe(false);
    await w.remove(w.organiser, filler.id);
    expect((await w.add(w.organiser, { name: "Nor now" }, full)).ok).toBe(
      false,
    );

    const fitsNow = await w.guestNamed("Fits now", full);
    await w.remove(w.organiser, fitsNow.id);
    const afterRemove = await w.add(w.organiser, { name: "Fits too" }, full);
    expect(afterRemove.ok, messages(afterRemove)).toBe(true);
  });

  it("Confirm an event with room for one more takes one guest and not two when they are added at the same moment", async () => {
    const w = await world();
    const id = await w.makeEvent({
      title: "One spot left",
      attendanceLimit: 2,
    });
    await w.signUps(1, id);
    const results = await Promise.all([
      w.add(w.organiser, { name: "First" }, id),
      w.add(w.organiser, { name: "Second" }, id),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await w.guestsOf(id)).toHaveLength(1);
    expect((await w.get(id)).spotsTaken).toBe(2);
  });

  it("Confirm guests take spots from members: a member is refused as full once guests fill the event, and can sign up again when a guest says No", async () => {
    const w = await world();
    const id = await w.makeEvent({
      title: "Guests fill it",
      attendanceLimit: 2,
    });
    await fillTo(w, id, 1, 1);
    const latecomer = await w.member();
    const refused = await w.evActions.signUpForEvent(w.db, w.as(latecomer), {
      id,
    });
    expect(refused.ok).toBe(false);
    expect(messages(refused)).toMatch(/full/i);

    const [guest] = await w.guestsOf(id);
    await w.answer(w.organiser, guest.id, "no");
    const admitted = await w.evActions.signUpForEvent(w.db, w.as(latecomer), {
      id,
    });
    expect(admitted.ok, messages(admitted)).toBe(true);
  });

  it("Confirm an event with no attendance limit takes guests without end", async () => {
    const w = await world();
    for (let i = 0; i < 12; i++) {
      const r = await w.add(w.organiser, { name: `Guest ${i}` });
      expect(r.ok, messages(r)).toBe(true);
    }
    expect(await w.guestsOf()).toHaveLength(12);
  });
});

describe("Guests on the event's list", () => {
  it("Confirm the event's read lists guests in the order they were added with their id, name, email and answer, apart from the members", async () => {
    const w = await world();
    const [member] = await w.signUps(1);
    await w.add(w.organiser, { name: "First", email: "first@example.com" });
    await w.tick(5);
    await w.add(w.organiser, { name: "Second" });
    const event = await w.get();
    expect(event.guests).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        name: "First",
        email: "first@example.com",
        answer: "needs-action",
      }),
      expect.objectContaining({
        id: expect.any(String),
        name: "Second",
        email: null,
        answer: "needs-action",
      }),
    ]);
    expect(event.signedUpIds).toEqual([member!.id]);
    expect(event.signUps).toEqual([
      expect.objectContaining({ memberId: member!.id }),
    ]);
  });

  it("Confirm a guest never earns credit: adding one writes no sign-up, member or credit, and a guest is on none of the lists closing reads", async () => {
    const w = await world();
    const [member] = await w.signUps(1);
    const before = {
      members: await w.count(w.s.members),
      signUps: await w.count(w.s.eventSignUps),
      credits: await w.count(w.s.credits),
    };
    await w.add(w.organiser, { name: "Sam Rivera", email: "sam@example.com" });
    await w.add(w.organiser, { name: "Alex Chen" });
    const sam = await w.guestNamed("Sam Rivera");
    const alex = await w.guestNamed("Alex Chen");
    await w.answer(w.organiser, sam.id, "yes");
    await w.answer(w.organiser, alex.id, "yes");

    expect({
      members: await w.count(w.s.members),
      signUps: await w.count(w.s.eventSignUps),
      credits: await w.count(w.s.credits),
    }).toEqual(before);
    const event = await w.get();
    expect(event.signedUpIds).toEqual([member!.id]);
    expect(event.signUps.map((s: Row) => s.memberId)).toEqual([member!.id]);
  });
});

describe("Removing a guest and changing an answer", () => {
  it("Confirm whoever can edit the event removes a guest, who then leaves the list and the count, and removing again is not found", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera" });
    await w.add(w.organiser, { name: "Alex Chen" });
    const sam = await w.guestNamed("Sam Rivera");
    const r = await w.remove(w.chair, sam.id);
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.guestsOf()).map((g) => g.name)).toEqual(["Alex Chen"]);
    expect((await w.get()).spotsTaken).toBe(1);

    expect(await w.remove(w.organiser, sam.id)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(
      await w.remove(w.organiser, "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11"),
    ).toEqual({ ok: false, error: "not-found" });
  });

  it("Confirm someone who can't edit the event can neither remove a guest nor change an answer, including the organiser of another event", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: "sam@example.com" });
    const [sam] = await w.guestsOf();
    const elsewhere = await w.member();
    await w.makeEvent({
      title: "Bake sale",
      organiserId: elsewhere.id,
      chairIds: [],
    });

    for (const who of [w.outsider, elsewhere]) {
      expect(await w.remove(who, sam.id)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await w.answer(who, sam.id, "yes")).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(
      await w.actions.removeGuest(w.db, null, { guestId: sam.id }),
    ).toEqual({ ok: false, error: "not-signed-in" });
    expect(await w.guestsOf()).toEqual([
      expect.objectContaining({ id: sam.id, answer: "needs-action" }),
    ]);
    expect(await w.audit("events.remove-guest")).toHaveLength(0);
    expect(await w.audit("events.set-guest-answer")).toHaveLength(0);
  });

  it("Confirm an answer can be set to Yes, No, Maybe and back to Needs action, anything else is refused, and an unknown guest is not found", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera" });
    const [sam] = await w.guestsOf();
    for (const value of ["yes", "no", "maybe", "needs-action"]) {
      const r = await w.answer(w.organiser, sam.id, value);
      expect(r.ok, messages(r)).toBe(true);
      expect((await w.guestsOf())[0].answer).toBe(value);
    }
    const bad = await w.answer(w.organiser, sam.id, "later");
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("invalid-input");
    expect((await w.guestsOf())[0].answer).toBe("needs-action");
    expect(
      await w.answer(
        w.organiser,
        "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11",
        "yes",
      ),
    ).toEqual({ ok: false, error: "not-found" });
  });
});

describe("Guests and the waiting list", () => {
  /** An event whose one spot a guest holds, and a member waiting for a spot. */
  async function guestHoldsTheOnlySpot(w: World) {
    const id = await w.makeEvent({ title: "Small event", attendanceLimit: 1 });
    const added = await w.add(w.organiser, { name: "Sam Rivera" }, id);
    expect(added.ok, messages(added)).toBe(true);
    const waiter = await w.member();
    const joined = await w.evActions.joinWaitlist(w.db, w.as(waiter), {
      eventId: id,
      askFirst: false,
    });
    expect(joined.ok, messages(joined)).toBe(true);
    expect(await w.waitingIds(id)).toEqual([waiter.id]);
    expect((await w.get(id)).signedUpIds).toEqual([]);
    return { id, waiter, sam: await w.guestNamed("Sam Rivera", id) };
  }

  it("Confirm removing the guest who fills an event moves the member waiting onto the sign-up list", async () => {
    const w = await world({ waitingListOn: true });
    const { id, waiter, sam } = await guestHoldsTheOnlySpot(w);

    const r = await w.remove(w.organiser, sam.id);
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.get(id)).signedUpIds).toEqual([waiter.id]);
    expect(await w.waitingIds(id)).toEqual([]);
    expect(await w.guestsOf(id)).toEqual([]);
    expect((await w.get(id)).spotsTaken).toBe(1);
  });

  it("Confirm a guest answering No gives their spot to the member waiting, and the guest stays on the list", async () => {
    const w = await world({ waitingListOn: true });
    const { id, waiter, sam } = await guestHoldsTheOnlySpot(w);

    const r = await w.answer(w.organiser, sam.id, "no");
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.get(id)).signedUpIds).toEqual([waiter.id]);
    expect(await w.waitingIds(id)).toEqual([]);
    expect(await w.guestsOf(id)).toEqual([
      expect.objectContaining({ id: sam.id, answer: "no" }),
    ]);
    expect((await w.get(id)).spotsTaken).toBe(1);
  });

  it("Confirm removing a guest who had already said No opens no spot, so the member waiting stays waiting", async () => {
    const w = await world({ waitingListOn: true });
    const id = await w.makeEvent({ title: "Small event", attendanceLimit: 2 });
    await w.add(w.organiser, { name: "Sam Rivera" }, id);
    const sam = await w.guestNamed("Sam Rivera", id);
    await w.answer(w.organiser, sam.id, "no");
    const members = await w.signUps(2, id);
    const waiter = await w.member();
    const joined = await w.evActions.joinWaitlist(w.db, w.as(waiter), {
      eventId: id,
      askFirst: false,
    });
    expect(joined.ok, messages(joined)).toBe(true);

    const r = await w.remove(w.organiser, sam.id);
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.get(id)).signedUpIds.sort()).toEqual(
      members.map((m) => m.id).sort(),
    );
    expect(await w.waitingIds(id)).toEqual([waiter.id]);
    expect((await w.get(id)).spotsTaken).toBe(2);
  });
});

describe("Guests in Google", () => {
  it("Confirm adding a guest with an email queues one row, and once delivered Google's copy of the event lists them as an attendee and Google is asked to email the invitation", async () => {
    const w = await world();
    expect(w.attendees()).toEqual([]);
    const before = w.writes().length;

    const r = await w.add(w.organiser, { email: "sam@example.com" });
    expect(r.ok, messages(r)).toBe(true);
    const rows = await w.attendeeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toEqual({ eventId: w.eventId });
    expect(w.attendees()).toEqual([]); // nothing goes before the outbox delivers

    await w.deliver();
    expect(w.attendees()).toEqual([
      expect.objectContaining({
        email: "sam@example.com",
        displayName: "Sam Rivera",
        responseStatus: "needsAction",
      }),
    ]);
    expect(w.attendees()).toHaveLength(1);
    const sent = w.writes();
    expect(sent.length).toBeGreaterThan(before);
    const last = sent[sent.length - 1]!;
    expect(last.query.sendUpdates).toBe("all");
    expect(last.authorization).toBe(`Bearer access-${CALENDAR_REFRESH}`);
    for (const row of await w.attendeeRows()) expect(row.doneAt).not.toBeNull();
  });

  it("Confirm a guest added by name only queues nothing and sends nothing to Google, and neither does answering for them or removing them", async () => {
    const w = await world();
    const changes = w.api.changes().length;

    await w.add(w.organiser, { name: "Sam Rivera" });
    const [sam] = await w.guestsOf();
    await w.answer(w.organiser, sam.id, "yes");
    await w.remove(w.organiser, sam.id);

    expect(await w.attendeeRows()).toHaveLength(0);
    await w.deliver();
    expect(w.api.changes()).toHaveLength(changes);
    expect(w.attendees()).toEqual([]);
  });

  it("Confirm only the guests who have an email are sent to Google as attendees, and each is a separate attendee with the name it was added under", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: "sam@example.com" });
    await w.add(w.organiser, { name: "No Email" });
    await w.add(w.organiser, { name: "Alex Chen", email: "alex@example.com" });
    await w.deliver();

    expect(
      w
        .attendees()
        .map((a) => [a.email, a.displayName])
        .sort(),
    ).toEqual([
      ["alex@example.com", "Alex Chen"],
      ["sam@example.com", "Sam Rivera"],
    ]);
  });

  it("Confirm changing a guest's answer reaches Google as accepted, tentative, declined and needsAction, whatever order the answers come in, each time it is saved", async () => {
    const w = await world();
    await w.add(w.organiser, { email: "sam@example.com" });
    await w.deliver();
    const [sam] = await w.guestsOf();

    const expected: [string, string][] = [
      ["yes", "accepted"],
      ["maybe", "tentative"],
      ["yes", "accepted"],
      ["no", "declined"],
      ["needs-action", "needsAction"],
      ["yes", "accepted"],
    ];
    for (const [value, status] of expected) {
      const r = await w.answer(w.organiser, sam.id, value);
      expect(r.ok, messages(r)).toBe(true);
      const pending = (await w.attendeeRows()).filter((row) => !row.doneAt);
      expect(pending).toHaveLength(1);
      expect(pending[0].payload).toEqual({
        eventId: w.eventId,
        guestId: sam.id,
      });
      await w.deliver();
      expect(w.attendees(), value).toEqual([
        expect.objectContaining({
          email: "sam@example.com",
          responseStatus: status,
        }),
      ]);
    }
  });

  it("Confirm removing a guest who has an email sends Google a write without them, even when they were the only one, and adding the same address again puts them back", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: "sam@example.com" });
    await w.add(w.organiser, { name: "Alex Chen", email: "alex@example.com" });
    await w.deliver();
    expect(w.attendees()).toHaveLength(2);

    const sam = await w.guestNamed("Sam Rivera");
    const alex = await w.guestNamed("Alex Chen");
    await w.remove(w.organiser, sam.id);
    const pending = (await w.attendeeRows()).filter((r) => !r.doneAt);
    expect(pending).toHaveLength(1);
    expect(pending[0].payload).toEqual({ eventId: w.eventId });
    await w.deliver();
    expect(w.attendees().map((a) => a.email)).toEqual(["alex@example.com"]);

    await w.remove(w.organiser, alex.id);
    await w.deliver();
    expect(w.attendees()).toEqual([]);

    const back = await w.add(w.organiser, {
      name: "Sam Rivera",
      email: "sam@example.com",
    });
    expect(back.ok, messages(back)).toBe(true);
    await w.deliver();
    expect(w.attendees().map((a) => a.email)).toEqual(["sam@example.com"]);
  });

  it("Confirm the event's ordinary sync after a guest was added, a title change or the daily check putting back a change made in Google, keeps the guest as an attendee", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: "sam@example.com" });
    await w.deliver();
    const [sam] = await w.guestsOf();
    await w.answer(w.organiser, sam.id, "yes");
    await w.deliver();

    const renamed = await w.evActions.updateEvent(
      w.db,
      { memberId: w.creator.id },
      { ...w.eventInput({ title: "Beach cleanup, moved" }), id: w.eventId },
    );
    expect(renamed.ok, messages(renamed)).toBe(true);
    await w.deliver();
    expect(w.onGoogle()!.summary).toBe("Beach cleanup, moved");
    expect(w.attendees()).toEqual([
      expect.objectContaining({
        email: "sam@example.com",
        displayName: "Sam Rivera",
        responseStatus: "accepted",
      }),
    ]);
    const written = w.writes();
    expect(written[written.length - 1]!.query.sendUpdates).toBe("all");

    w.api.edit(w.googleId, { summary: "Changed in Google" });
    await w.sweep();
    expect(w.onGoogle()!.summary).toBe("Beach cleanup, moved");
    expect(w.attendees().map((a) => a.email)).toEqual(["sam@example.com"]);
  });
});

describe("Guests' own answers in Google", () => {
  const SAM = "sam@example.com";
  const ALEX = "alex@example.com";
  const JO = "jo@example.com";
  const THREE: [string, string][] = [
    ["Sam Rivera", SAM],
    ["Alex Chen", ALEX],
    ["Jo Park", JO],
  ];

  /** Sam and Alex are guests with an address, on Google's copy, not yet answered. */
  async function invited(w: World) {
    await w.add(w.organiser, { name: "Sam Rivera", email: SAM });
    await w.add(w.organiser, { name: "Alex Chen", email: ALEX });
    await w.deliver();
    expect(w.statuses()).toEqual({
      [SAM]: "needsAction",
      [ALEX]: "needsAction",
    });
  }

  it("Confirm a guest who accepted in Google is still accepted on Google after another guest is added, and the new guest goes out as needsAction", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: SAM });
    await w.deliver();
    w.answersInGoogle(SAM, "accepted");

    const added = await w.add(w.organiser, { name: "Alex Chen", email: ALEX });
    expect(added.ok, messages(added)).toBe(true);
    await w.deliver();
    expect(w.statuses()).toEqual({ [SAM]: "accepted", [ALEX]: "needsAction" });

    // What HQ sent, not only what Google kept.
    const writes = w.writes();
    const last = writes[writes.length - 1]!;
    expect(last.query.sendUpdates).toBe("all");
    expect(last.body!.attendees).toHaveLength(2);
    expect(last.body!.attendees).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ email: SAM, responseStatus: "accepted" }),
        expect.objectContaining({ email: ALEX, responseStatus: "needsAction" }),
      ]),
    );
  });

  it("Confirm a guest who accepted in Google is still accepted on Google after another guest is removed", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "accepted");

    await w.remove(w.organiser, (await w.guestNamed("Alex Chen")).id);
    await w.deliver();
    expect(w.statuses()).toEqual({ [SAM]: "accepted" });
  });

  it("Confirm a guest who accepted in Google is still accepted on Google after an ordinary edit of the event rewrites it, even when HQ holds a different answer for them", async () => {
    const w = await world();
    await invited(w);
    // HQ's own answer for Sam is Maybe; then Sam accepts in Google, where HQ can't see it.
    await w.answer(w.organiser, (await w.guestNamed("Sam Rivera")).id, "maybe");
    await w.deliver();
    expect(w.statuses()[SAM]).toBe("tentative");
    w.answersInGoogle(SAM, "accepted");

    const renamed = await w.evActions.updateEvent(
      w.db,
      { memberId: w.creator.id },
      { ...w.eventInput({ title: "Beach cleanup, moved" }), id: w.eventId },
    );
    expect(renamed.ok, messages(renamed)).toBe(true);
    await w.deliver();
    expect(w.onGoogle()!.summary).toBe("Beach cleanup, moved");
    expect(w.statuses()).toEqual({ [SAM]: "accepted", [ALEX]: "needsAction" });
  });

  it("Confirm a guest who answers in Google at the moment HQ saves a change to the event keeps their answer, and the change still goes out", async () => {
    const w = await world();
    await invited(w);
    const renamed = await w.evActions.updateEvent(
      w.db,
      { memberId: w.creator.id },
      { ...w.eventInput({ title: "Beach cleanup, moved" }), id: w.eventId },
    );
    expect(renamed.ok, messages(renamed)).toBe(true);
    // After HQ read the answers, before its write arrives.
    w.api.beforeNextPut(() => w.answersInGoogle(SAM, "accepted"));
    const { failed } = await w.deliver();
    expect(failed).toBe(0);
    expect(w.onGoogle()!.summary).toBe("Beach cleanup, moved");
    expect(w.statuses()).toEqual({ [SAM]: "accepted", [ALEX]: "needsAction" });
  });

  it("Confirm a guest who accepted in Google is still accepted on Google after the daily check puts back a change made in Google", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(SAM, "accepted");

    w.api.edit(w.googleId, { summary: "Changed in Google" });
    await w.sweep();
    expect(w.onGoogle()!.summary).toBe("Beach cleanup");
    expect(w.statuses()).toEqual({ [SAM]: "accepted", [ALEX]: "needsAction" });
  });

  it("Confirm every answer a guest can give in Google is kept, declined and tentative as well as accepted, while guests who haven't answered, old and new, go out as needsAction", async () => {
    const w = await world();
    for (const [name, email] of THREE) {
      await w.add(w.organiser, { name, email });
    }
    await w.deliver();
    w.answersInGoogle(SAM, "declined");
    w.answersInGoogle(ALEX, "tentative");

    await w.add(w.organiser, { name: "Kim Lee", email: "kim@example.com" });
    await w.deliver();
    expect(w.statuses()).toEqual({
      [SAM]: "declined",
      [ALEX]: "tentative",
      [JO]: "needsAction",
      "kim@example.com": "needsAction",
    });
  });

  it("Confirm an organiser changing one guest's answer in HQ reaches Google for that guest only, queued with that guest's id, while the other guest's answer in Google stays", async () => {
    const w = await world();
    await invited(w);
    // HQ holds Going for Alex; Alex then declines in Google, where HQ can't see it.
    await w.answer(w.organiser, (await w.guestNamed("Alex Chen")).id, "yes");
    await w.deliver();
    expect(w.statuses()[ALEX]).toBe("accepted");
    w.answersInGoogle(ALEX, "declined");

    const sam = await w.guestNamed("Sam Rivera");
    const r = await w.answer(w.organiser, sam.id, "maybe");
    expect(r.ok, messages(r)).toBe(true);
    const pending = (await w.attendeeRows()).filter((row) => !row.doneAt);
    expect(pending).toHaveLength(1);
    expect(pending[0].payload).toEqual({ eventId: w.eventId, guestId: sam.id });

    await w.deliver();
    expect(w.statuses()).toEqual({ [SAM]: "tentative", [ALEX]: "declined" });
  });

  it("Confirm answers changed in HQ for two guests before anything is delivered both reach Google, the latest answer each, and a third guest's answer in Google stays", async () => {
    const w = await world();
    for (const [name, email] of THREE) {
      await w.add(w.organiser, { name, email });
    }
    await w.deliver();
    w.answersInGoogle(JO, "accepted");

    const sam = await w.guestNamed("Sam Rivera");
    const alex = await w.guestNamed("Alex Chen");
    await w.answer(w.organiser, sam.id, "yes");
    await w.answer(w.organiser, alex.id, "no");
    await w.answer(w.organiser, sam.id, "maybe");
    await w.deliver();
    expect(w.statuses()).toEqual({
      [SAM]: "tentative",
      [ALEX]: "declined",
      [JO]: "accepted",
    });
    for (const row of await w.attendeeRows()) expect(row.doneAt).not.toBeNull();
  });

  it("Confirm an answer queued for a guest who is removed before it is delivered doesn't stick the outbox, and the others keep their answers in Google", async () => {
    const w = await world();
    await invited(w);
    w.answersInGoogle(ALEX, "accepted");

    const sam = await w.guestNamed("Sam Rivera");
    await w.answer(w.organiser, sam.id, "yes");
    await w.remove(w.organiser, sam.id);
    await w.deliver();
    for (const row of await w.attendeeRows()) expect(row.doneAt).not.toBeNull();
    expect(w.statuses()).toEqual({ [ALEX]: "accepted" });
  });

  it("Confirm a guest's answer in Google is kept when Google holds their address in a different case than HQ does", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: SAM });
    await w.deliver();
    // Google keeps the address as the guest's account spells it.
    w.api.edit(w.googleId, {
      attendees: [
        {
          ...w.attendees()[0],
          email: "Sam@Example.com",
          responseStatus: "accepted",
        },
      ],
    });

    await w.add(w.organiser, { name: "Alex Chen", email: ALEX });
    await w.deliver();
    expect(w.attendees()).toHaveLength(2);
    expect(w.statuses()).toEqual({ [SAM]: "accepted", [ALEX]: "needsAction" });
  });
});

describe("The guests feature switch", () => {
  it("Confirm the guests switch is on the list of feature switches with no pages of its own", async () => {
    const { FEATURES, featureForPath } = await load(
      "@root/server/features/list.ts",
    );
    const guests = FEATURES.find((f: { name: string }) => f.name === "guests");
    expect(guests).toBeDefined();
    expect(guests.paths).toEqual([]);
    const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
    expect(featureForPath(`/events/${id}`)).not.toBe("guests");
  });

  it("Confirm every guest action answers not found while the guests switch is off, even for the organiser, and nothing changes or is queued", async () => {
    const w = await world();
    await w.add(w.organiser, { name: "Sam Rivera", email: "sam@example.com" });
    await w.deliver();
    const [sam] = await w.guestsOf();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "guests"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const rowsBefore = (await w.outboxRows()).length;

    const results = await Promise.all([
      w.add(w.organiser, { name: "Alex Chen", email: "alex@example.com" }),
      w.answer(w.organiser, sam.id, "yes"),
      w.remove(w.organiser, sam.id),
    ]);
    for (const r of results)
      expect(r).toEqual({ ok: false, error: "not-found" });
    expect(await w.guestsOf()).toEqual([
      expect.objectContaining({ id: sam.id, answer: "needs-action" }),
    ]);
    expect((await w.outboxRows()).length).toBe(rowsBefore);
  });
});

describe("Guests and the Google calendar holding their event", () => {
  /** Delivers until no work is left in the outbox. */
  async function deliverAll(w: World) {
    for (let i = 0; i < 10; i++) {
      await w.deliver();
      if ((await w.outboxRows()).every((r) => r.doneAt)) return;
    }
    expect((await w.outboxRows()).filter((r) => !r.doneAt)).toEqual([]);
  }

  async function dailyCheck(w: World) {
    const { checkGoogleCalendars } = await load(
      "@root/server/google/calendar-sync.ts",
    );
    await checkGoogleCalendars(w.db);
    await deliverAll(w);
  }

  it("Confirm a guest invited by email keeps their invitation and their answer when the event moves off a calendar only some people can see", async () => {
    const w = await world();
    const manager = await w.member();
    const role = (
      await w.db.insert(w.s.roles).values({ name: "Calendars" }).returning()
    )[0];
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "manage-calendars" });
    const [term] = await w.db.select().from(w.s.terms);
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: manager.id });
    const cal = await load("@root/server/actions/calendars.ts");
    const make = async (name: string, extra: Row = {}) => {
      const r = await cal.createCalendar(w.db, w.as(manager), {
        name,
        ...extra,
      });
      expect(r.ok, messages(r)).toBe(true);
      return r.data.id as string;
    };
    const limited = await make("Committee", {
      audience: {
        kind: "custom",
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [manager.id],
      },
    });
    const open = await make("Open");
    const move = async (calendarId: string) => {
      const r = await w.evActions.updateEvent(w.db, w.as(w.creator), {
        ...w.eventInput(),
        id: w.eventId,
        calendarId,
      });
      expect(r.ok, messages(r)).toBe(true);
    };
    await move(limited);
    await deliverAll(w);
    await w.add(w.organiser, { email: "sam@example.com" });
    await deliverAll(w);
    w.answersInGoogle("sam@example.com", "accepted");

    await move(open);
    await deliverAll(w);
    await dailyCheck(w);

    const on = w.api.calendars().filter((c) => c.events.has(w.googleId));
    expect(on).toHaveLength(1);
    expect(on[0]!.acl.map((rule) => rule.scope.type)).not.toContain("default");
    expect(w.statuses()).toEqual({ "sam@example.com": "accepted" });
  });

  it("Confirm a guest invited by email keeps their invitation and their answer when Everyone in the chapter is chosen and the event goes on the public Google calendar", async () => {
    const w = await world();
    const manager = await w.member();
    const role = (
      await w.db.insert(w.s.roles).values({ name: "Calendars" }).returning()
    )[0];
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "manage-calendars" });
    const [term] = await w.db.select().from(w.s.terms);
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: manager.id });
    const cal = await load("@root/server/actions/calendars.ts");
    const make = async (name: string, extra: Row = {}) => {
      const r = await cal.createCalendar(w.db, w.as(manager), {
        name,
        ...extra,
      });
      expect(r.ok, messages(r)).toBe(true);
      return r.data.id as string;
    };
    const limited = await make("Committee", {
      audience: {
        kind: "custom",
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [manager.id],
      },
    });
    const open = await make("Open");
    const move = async (calendarId: string) => {
      const r = await w.evActions.updateEvent(w.db, w.as(w.creator), {
        ...w.eventInput(),
        id: w.eventId,
        calendarId,
      });
      expect(r.ok, messages(r)).toBe(true);
    };
    await move(limited);
    await deliverAll(w);
    await w.add(w.organiser, { email: "sam@example.com" });
    await deliverAll(w);
    w.answersInGoogle("sam@example.com", "accepted");

    await move(open);
    await deliverAll(w);
    await dailyCheck(w);

    const on = w.api.calendars().filter((c) => c.events.has(w.googleId));
    expect(on).toHaveLength(1);
    expect(on[0]!.acl.map((rule) => rule.scope.type)).not.toContain("default");
    expect(w.statuses()).toEqual({ "sam@example.com": "accepted" });

    const saved = await w.evActions.updateEvent(w.db, w.as(w.creator), {
      ...w.eventInput(),
      id: w.eventId,
      choseEveryone: true,
    });
    expect(saved.ok, messages(saved)).toBe(true);
    await deliverAll(w);
    await dailyCheck(w);

    const after = w.api.calendars().filter((c) => c.events.has(w.googleId));
    expect(after.map((c) => c.summary)).toEqual(["Open"]);
    expect(after[0]!.acl.map((rule) => rule.scope.type)).toContain("default");
    expect(w.statuses()).toEqual({ "sam@example.com": "accepted" });
  });

  /**
   * Upcoming events, each with a guest invited by email, whose Google copies
   * lack the setting that hides guests from each other. Returned soonest
   * first, made in another order.
   */
  async function lacking(w: World, count: number) {
    const made: { day: number; id: string }[] = [];
    // Every date is after the event the world starts with, which has no guest.
    for (let i = 0; i < count; i++) {
      const day = ((i * 7) % count) + 1;
      const date = new Date(Date.UTC(2027, 2, 2 + day))
        .toISOString()
        .slice(0, 10);
      const id = await w.makeEvent({
        title: `Meetup ${day}`,
        starts: `${date}T14:00`,
        ends: `${date}T16:00`,
      });
      const r = await w.add(w.organiser, { email: "sam@example.com" }, id);
      expect(r.ok, messages(r)).toBe(true);
      made.push({ day, id });
    }
    await deliverAll(w);
    const ids = made.sort((a, b) => a.day - b.day).map((e) => e.id);
    for (const id of ids) delete copyOf(w, id).guestsCanSeeOtherGuests;
    return ids;
  }
  const copyOf = (w: World, id: string) => w.api.find(hyphenless(id))!.event;
  const hidden = (w: World, ids: string[]) =>
    ids.filter((id) => copyOf(w, id).guestsCanSeeOtherGuests === false);
  const writesTo = (w: World, id: string, from: number) =>
    w.api
      .changes()
      .slice(from)
      .filter(
        (c) =>
          c.path.endsWith(`/events/${hyphenless(id)}`) ||
          c.body?.id === hyphenless(id),
      );

  it("Confirm the daily check hides guests from each other on an upcoming event with an emailed guest without emailing anyone, and leaves events with no such guest alone", async () => {
    const w = await world();
    const [invited] = await lacking(w, 1);
    const nameOnly = await w.makeEvent({ title: "Name only" });
    await w.add(w.organiser, { name: "No Address" }, nameOnly);
    await deliverAll(w);
    delete copyOf(w, nameOnly).guestsCanSeeOtherGuests;
    delete copyOf(w, w.eventId).guestsCanSeeOtherGuests;
    const from = w.api.changes().length;

    await dailyCheck(w);

    expect(copyOf(w, invited!).guestsCanSeeOtherGuests).toBe(false);
    expect(copyOf(w, invited!).attendees).toEqual([
      expect.objectContaining({ email: "sam@example.com" }),
    ]);
    const writes = writesTo(w, invited!, from);
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) expect(write.query.sendUpdates).toBe("none");
    expect(writesTo(w, nameOnly, from)).toEqual([]);
    expect(writesTo(w, w.eventId, from)).toEqual([]);
  });

  it("Confirm the daily check hides guests on at most 25 events a day, soonest first, and does the rest on later days", async () => {
    const w = await world();
    const ids = await lacking(w, 27);

    await dailyCheck(w);
    expect(hidden(w, ids)).toEqual(ids.slice(0, 25));
    await dailyCheck(w);
    expect(hidden(w, ids)).toEqual(ids.slice(0, 25));

    await w.tick(24 * 60);
    await dailyCheck(w);
    expect(hidden(w, ids)).toEqual(ids);
  });
});

describe("Who Google emails when an event moves between calendars", () => {
  async function deliverAll(w: World) {
    for (let i = 0; i < 10; i++) {
      await w.deliver();
      if ((await w.outboxRows()).every((r) => r.doneAt)) return;
    }
    expect((await w.outboxRows()).filter((r) => !r.doneAt)).toEqual([]);
  }

  /** The event with an emailed guest, on a calendar only some people can see. */
  async function invitedWorld() {
    const w = await world();
    const manager = await w.member();
    const role = (
      await w.db.insert(w.s.roles).values({ name: "Calendars" }).returning()
    )[0];
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "manage-calendars" });
    const [term] = await w.db.select().from(w.s.terms);
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: manager.id });
    const cal = await load("@root/server/actions/calendars.ts");
    const make = async (name: string, extra: Row = {}) => {
      const r = await cal.createCalendar(w.db, w.as(manager), {
        name,
        ...extra,
      });
      expect(r.ok, messages(r)).toBe(true);
      return r.data.id as string;
    };
    const limited = await make("Committee", {
      audience: {
        kind: "custom",
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [manager.id],
      },
    });
    const open = await make("Open");
    const second = await make("Second open");
    const save = async (over: Row) => {
      const r = await w.evActions.updateEvent(w.db, w.as(w.creator), {
        ...w.eventInput(),
        id: w.eventId,
        ...over,
      });
      expect(r.ok, messages(r)).toBe(true);
    };
    await save({ calendarId: limited });
    await deliverAll(w);
    await w.add(w.organiser, { email: "sam@example.com" });
    await deliverAll(w);
    /** Writes carrying the event since a number of writes. */
    const since = (from: number) => w.writes().slice(from);
    const emailing = (from: number) =>
      since(from).filter((c) => c.query.sendUpdates !== "none");
    const holder = () =>
      w.api.calendars().filter((c) => c.events.has(w.googleId));
    return { w, open, second, save, since, emailing, holder };
  }

  it("Confirm a new title saved as the event goes on a public Google calendar emails its guests once", async () => {
    const { w, open, save, since, holder } = await invitedWorld();
    await save({ calendarId: open });
    await deliverAll(w);
    const from = w.writes().length;

    await save({ title: "Beach cleanup, moved", choseEveryone: true });
    await deliverAll(w);

    expect(holder().map((c) => c.summary)).toEqual(["Open"]);
    const writes = since(from);
    const invited = writes.filter(
      (c) => c.body?.attendees && c.query.sendUpdates === "all",
    );
    expect(invited.map((c) => c.body!.summary)).toEqual([
      "Beach cleanup, moved",
    ]);
    for (const other of writes.filter((c) => c !== invited[0]))
      expect(other.query.sendUpdates).toBe("none");
  });

  it("Confirm moving an event with nothing else changed emails no one", async () => {
    const { w, open, second, save, emailing, holder } = await invitedWorld();
    const moves: [string, Row, string | null][] = [
      ["off a calendar for some people", { calendarId: open }, null],
      ["onto the public calendar", { choseEveryone: true }, "Open"],
      ["to another calendar", { calendarId: second }, "Second open"],
    ];
    for (const [move, change, on] of moves) {
      const from = w.writes().length;
      await save(change);
      await deliverAll(w);
      expect(holder(), move).toHaveLength(1);
      if (on) expect(holder()[0]!.summary, move).toBe(on);
      expect(
        emailing(from).map((c) => `${c.method} ${c.query.sendUpdates}`),
        move,
      ).toEqual([]);
    }
    expect(w.statuses()).toEqual({ "sam@example.com": "needsAction" });
  });

  it("Confirm a guest added as the event moves is invited by email", async () => {
    const { w, open, save, since } = await invitedWorld();
    const from = w.writes().length;

    await save({ calendarId: open });
    await w.add(w.organiser, { name: "Alex Chen", email: "alex@example.com" });
    await deliverAll(w);

    const first = since(from).find((c) =>
      (c.body?.attendees as Row[] | undefined)?.some(
        (a) => a.email === "alex@example.com",
      ),
    );
    expect(first?.query.sendUpdates).toBe("all");
  });

  for (const [how, lose] of [
    ["gone altogether", (w: World) => w.api.remove(w.googleId)],
    [
      "kept as cancelled",
      (w: World) => w.api.edit(w.googleId, { status: "cancelled" }),
    ],
  ] as const) {
    it(`Confirm an event whose Google copy was deleted by hand, ${how}, is made again on the public calendar and emails its guests once`, async () => {
      const { w, open, save } = await invitedWorld();
      lose(w);
      const emailed: typeof w.api.calls = [];
      vi.stubGlobal("fetch", (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        // The fake records a call as it receives it.
        const at = w.api.calls.length;
        const answer = await w.api.fetch(input, init);
        const call = w.api.calls[at]!;
        if (
          answer.ok &&
          call.method !== "GET" &&
          call.body?.attendees &&
          call.query.sendUpdates === "all"
        )
          emailed.push(call);
        return answer;
      }) as typeof fetch);

      await save({ calendarId: open, choseEveryone: true });
      await deliverAll(w);

      const copy = w.api.calendar("Open")!.events.get(w.googleId);
      expect(copy).toBeDefined();
      expect(copy!.status).not.toBe("cancelled");
      expect((copy!.attendees as Row[]).map((a) => a.email)).toEqual([
        "sam@example.com",
      ]);
      expect(emailed).toHaveLength(1);
    });
  }
});
