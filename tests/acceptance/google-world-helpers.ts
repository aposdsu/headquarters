// A chapter with its Google calendar connected and members who can connect
// theirs, for the tests of what reaches Google. Not a test file. Everything
// runs on PGlite with the fake Google Calendar stubbed over the global fetch,
// so nothing reaches the real Google and no email is sent.
import { randomBytes } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { expect, vi } from "vitest";
import { createFakeCalendarApi } from "./fake-google-calendar-api.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
// Loaded when a test runs, so each test reads the app as it is.
const load = (path: string): Promise<Any> =>
  import(/* @vite-ignore */ "../../" + path);

export const PINNED = new Date("2027-02-10T20:00:00Z");
const SECRET = "test-secret-for-google-world-0123456789abcdef0123";
const READ = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const ADDING = "https://www.googleapis.com/auth/calendar.events.owned";

export const hyphenless = (...ids: string[]) =>
  ids.join("").replaceAll("-", "").toLowerCase();

const closers: (() => Promise<void>)[] = [];
let savedSwitches: string | undefined;

/** Call in `beforeEach`. */
export function saveSwitches() {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
}

/** Call in `afterEach`. */
export async function closeWorlds() {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  (await load("server/clock.ts")).unpinClock();
  while (closers.length) await closers.pop()!();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("server/features/check.ts")).clearSwitchCache();
}

export async function googleWorld() {
  const clock = await load("server/clock.ts");
  clock.pinClock(PINNED);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://hq.example.test",
    // No job queue: the test delivers the outbox itself.
    QSTASH_TOKEN: "",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api = createFakeCalendarApi();
  vi.stubGlobal("fetch", api.fetch);

  const s = await load("server/db/schema.ts");
  const t = await (await load("tests/support/db.ts")).createTestDb();
  closers.push(t.close);
  const db = t.db;

  await db.insert(s.terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await db
    .insert(s.featureSwitches)
    .values(
      [
        "requirements",
        "events",
        "guests",
        "linked-events",
        "remove-members",
        "calendar-reading",
        "google-calendars",
        "calendar-adding",
      ].map((name) => ({ name, state: "everyone" })),
    );
  const { clearSwitchCache } = await load("server/features/check.ts");
  clearSwitchCache();
  await (
    await load("server/google/tokens.ts")
  ).saveGoogleConnection(
    db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: "calendar-refresh-token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );

  const actions = {
    ...(await load("server/actions/events.ts")),
    ...(await load("server/actions/guests.ts")),
    ...(await load("server/actions/google-calendar.ts")),
    ...(await load("server/actions/members.ts")),
    ...(await load("server/actions/requirements.ts")),
    ...(await load("server/actions/chapter-settings.ts")),
  };
  const { getEvent } = await load("server/events.ts");
  const { handlers } = await load("server/jobs/handlers.ts");
  const { processOutbox } = await load("server/jobs/outbox.ts");
  const calendarSync = await load("server/google/calendar-sync.ts");
  const memberCopies = await load("server/google/member-copies.ts");

  // Only the work that goes to Google Calendar runs; emails and the rest of
  // the outbox are marked done without being carried out.
  const google = {
    ...calendarSync.googleCalendarHandlers(),
    ...memberCopies.memberCopyHandlers(),
  } as Record<string, unknown>;
  const calendarOnly = Object.fromEntries(
    Object.keys(handlers).map((kind) => [
      kind,
      google[kind] ?? (async () => {}),
    ]),
  );
  /** What QStash's delivery does; nothing may fail. */
  const deliver = async () => {
    const result = await processOutbox(db, calendarOnly);
    expect(result.failed, "outbox rows that failed").toBe(0);
  };

  const must = async (result: Promise<Any>) => {
    const r = await result;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };

  let n = 0;
  const person = async ({ admin = false, account = false } = {}) => {
    const i = ++n;
    const email = `person${i}@example.test`;
    const userId = account ? `user-${i}` : null;
    if (userId)
      await db
        .insert(s.accounts)
        .values({ id: userId, name: `Person ${i}`, email });
    const [m] = await db
      .insert(s.members)
      .values({
        firstName: "Test",
        lastName: `Person${i}`,
        email,
        accountId: userId,
      })
      .returning();
    if (admin) await db.insert(s.admins).values({ memberId: m.id });
    return {
      id: m.id as string,
      as: { memberId: m.id as string },
      userId,
      n: i,
    };
  };
  const admin = await person({ admin: true });

  type Person = Awaited<ReturnType<typeof person>>;

  /** Connects the member's own Google Calendar, allowing HQ to add events. */
  const connect = async (m: Person) => {
    const refresh = `refresh-${m.n}`;
    const personal = `person${m.n}@example.com`;
    const classes = `classes${m.n}@group.calendar.google.com`;
    api.memberCalendars(refresh, [
      { id: personal, name: "Personal" },
      { id: classes, name: "CS classes" },
    ]);
    await db.insert(s.signInMethods).values({
      id: `calendar-${m.userId}`,
      accountId: personal,
      providerId: "google-calendar",
      userId: m.userId,
      accessToken: await symmetricEncrypt({ key: SECRET, data: "stale" }),
      refreshToken: await symmetricEncrypt({ key: SECRET, data: refresh }),
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: [...READ, ADDING].join(","),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { personal, classes };
  };
  const member = () => person({ account: true });
  const connected = async () => {
    const m = await member();
    return { ...m, ...(await connect(m)) };
  };

  const service = (
    await must(
      actions.createRequirement(db, admin.as, {
        name: "Service",
        kind: "hours",
      }),
    )
  ).id as string;
  // The calendar is in Google before any event goes into it.
  await deliver();

  const eventInput = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const event = async (over: Record<string, unknown> = {}) =>
    (await must(actions.createEvent(db, admin.as, eventInput(over))))
      .id as string;
  const addGuest = async (eventId: string, email = "guest@example.com") =>
    (
      await must(
        actions.addGuest(db, admin.as, { eventId, name: "Sam Guest", email }),
      )
    ).id as string;
  const signUp = (m: Person, id: string) =>
    must(actions.signUpForEvent(db, m.as, { id }));
  const cancel = (id: string, applyTo = "this") =>
    must(actions.cancelEvent(db, admin.as, { id, applyTo }));
  const get = (id: string): Promise<Any> => getEvent(db, id);

  /** The event on the chapter's calendar in Google, or null. */
  const onChapter = (id: string) => api.find(hyphenless(id));
  /** The member's own copy in Google, or null. */
  const copyOf = (eventId: string, m: Person) =>
    api.find(hyphenless(eventId, m.id));
  /** Calls to Google that changed the chapter calendar's copy of the event. */
  const chapterCalls = (id: string) =>
    api.changes().filter((c) => {
      const googleId = hyphenless(id);
      return c.path.endsWith(`/events/${googleId}`) || c.body?.id === googleId;
    });
  const deletesOf = (id: string) =>
    chapterCalls(id).filter((c) => c.method === "DELETE");
  const writesOf = (id: string) =>
    chapterCalls(id).filter((c) => c.method !== "DELETE");

  /** HQ's records about the member's Google Calendar. */
  const records = async (memberId: string) => ({
    adding: await db
      .select()
      .from(s.memberCalendarAdding)
      .where(eq(s.memberCalendarAdding.memberId, memberId)),
    copies: await db
      .select()
      .from(s.memberEventCopies)
      .where(and(eq(s.memberEventCopies.memberId, memberId))),
  });

  const setSwitch = async (name: string, state: "everyone" | "off") => {
    await db
      .update(s.featureSwitches)
      .set({ state })
      .where(eq(s.featureSwitches.name, name));
    clearSwitchCache();
  };

  return {
    db,
    s,
    api,
    actions,
    clock,
    deliver,
    must,
    admin,
    member,
    connect,
    connected,
    eventInput,
    event,
    addGuest,
    signUp,
    cancel,
    get,
    onChapter,
    copyOf,
    chapterCalls,
    deletesOf,
    writesOf,
    records,
    setSwitch,
    checkDaily: () => calendarSync.checkGoogleCalendars(db),
    catchUpOffer: (memberId: string) =>
      memberCopies.catchUpOffer(db, memberId) as Promise<{
        count: number;
        calendarName: string;
      } | null>,
  };
}
