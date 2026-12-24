import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { GET as calendarFile } from "@/app/(app)/(shell)/events/[id]/calendar.ics/route.ts";
import { createAccount } from "@/server/accounts.ts";
import {
  events,
  featureSwitches,
  members,
  sessions,
  systemAdmins,
  systemAdminSessions,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { sessionCookies, systemSessionCookies } from "../support/auth.ts";
import { createTestDb } from "../support/db.ts";

// Who a page's lookup sends to sign in when there's no member, with Next's
// request functions stood in for and a real session in the database, and what
// an event's calendar file answers when it has no file to give. The screens are in ended-session-links.spec.ts.

/** What the proxy sets on every page request: the path and query asked for. */
const PATH = "x-app-path";

const state = vi.hoisted(() => ({
  db: null as unknown,
  headers: new Headers(),
}));
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirected to ${to}`);
  }
}
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Each call is its own request here.
  cache: <T>(fn: T) => fn,
}));
vi.mock("next/headers", () => ({
  headers: async () => state.headers,
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => state.db }));

process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
process.env.BETTER_AUTH_URL = "http://localhost:3000";

const { getRequestActor } = await import("@/server/request.ts");
const { requireFeature } = await import("@/server/features/page.ts");

let t: Awaited<ReturnType<typeof createTestDb>>;
const EMAIL = "ended@example.test";
let memberId: string;
let accountId: string;
let systemEmail: string;
const forced = process.env.APP_SWITCHES;

beforeAll(async () => {
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  state.db = t.db;
  accountId = (
    await createAccount(t.db, {
      email: EMAIL,
      password: "a-long-made-up-password-for-tests",
      name: "Pat Ended",
    })
  ).id;
  const [member] = await t.db
    .insert(members)
    .values({
      firstName: "Pat",
      lastName: "Ended",
      email: EMAIL,
      accountId,
    })
    .returning({ id: members.id });
  memberId = member!.id;
  systemEmail = "system@example.test";
  const now = new Date();
  await t.db.insert(systemAdmins).values({
    id: "system-admin-1",
    name: systemEmail,
    email: systemEmail,
    emailVerified: true,
    twoFactorEnabled: true,
    createdAt: now,
    updatedAt: now,
  });
});
afterAll(async () => {
  if (forced !== undefined) process.env.APP_SWITCHES = forced;
  await t.close();
});
beforeEach(async () => {
  clearSwitchCache();
  await t.db.delete(sessions);
  await t.db.delete(systemAdminSessions);
});

/** The cookie header of a new session, without the 5-minute cached copy. */
async function cookieFor(email: string) {
  const cookies = await sessionCookies(t.db, email);
  return cookies
    .filter((c) => !/session_data/.test(c.name))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

/** The cookie of a session since ended on the server. */
async function endedCookie() {
  const cookie = await cookieFor(EMAIL);
  await t.db.delete(sessions).where(eq(sessions.userId, accountId));
  return cookie;
}

function request(
  cookie: string,
  path?: string,
  extra: Record<string, string> = {},
) {
  state.headers = new Headers({
    cookie,
    ...(path === undefined ? {} : { [PATH]: path }),
    ...extra,
  });
}

const signInFor = (path: string) =>
  `/session-ended?next=${encodeURIComponent(path)}`;

describe("a page's lookup", () => {
  it.each([
    "/",
    "/help",
    "/events",
    "/events?view=list",
    "/members",
    "/groups",
    "/tasks/new",
  ])("Confirm %s sends an ended session to sign in", async (path) => {
    request(await endedCookie(), path);
    await expect(getRequestActor()).rejects.toMatchObject({
      to: signInFor(path),
    });
  });

  it("Confirm a session that is fine gets its member", async () => {
    request(await cookieFor(EMAIL), "/members");
    await expect(getRequestActor()).resolves.toEqual({ memberId });
  });

  it("Confirm a system admin's session alone is not a member's: a member's page sends it to sign in", async () => {
    const cookies = await systemSessionCookies(t.db, systemEmail);
    request(
      cookies
        .filter((c) => !/session_data/.test(c.name))
        .map((c) => `${c.name}=${c.value}`)
        .join("; "),
      "/members",
    );
    await expect(getRequestActor()).rejects.toMatchObject({
      to: expect.stringMatching(/^\/(sign-in|session-ended)/),
    });
    // Looked up, not signed out: the system admin's session is still there.
    expect(await t.db.select().from(systemAdminSessions)).toHaveLength(1);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
  });

  it("Confirm a database failure while the session is read is thrown, not taken for signed out", async () => {
    request(await cookieFor(EMAIL), "/members");
    await t.client.exec("alter table session rename to session_away");
    try {
      const failed = await getRequestActor().then(
        () => null,
        (e: unknown) => e,
      );
      expect(failed).toBeInstanceOf(Error);
      expect(failed).not.toBeInstanceOf(Redirected);
    } finally {
      await t.client.exec("alter table session_away rename to session");
    }
  });
});

describe("what answers for itself", () => {
  it("Confirm a Server Action with an ended session gets no member and no redirect", async () => {
    request(await endedCookie(), "/members", { "next-action": "abc123" });
    await expect(getRequestActor()).resolves.toBeNull();
  });

  it("Confirm an API route handler with an ended session gets no member and no redirect", async () => {
    // The proxy leaves /api alone, so no path header is set.
    request(await endedCookie());
    await expect(getRequestActor()).resolves.toBeNull();
  });

  it.each(["/welcome/about", "/about"])(
    "Confirm %s, outside the app shell, gets no member and no redirect",
    async (path) => {
      request(await endedCookie(), path);
      await expect(getRequestActor()).resolves.toBeNull();
    },
  );
});

it("Confirm a page behind a switch that's on for some people sends an ended session to sign in, not to not found", async () => {
  await t.db.insert(featureSwitches).values({ name: "roster", state: "some" });
  request(await endedCookie(), "/members");
  await expect(requireFeature("roster")).rejects.toMatchObject({
    to: signInFor("/members"),
  });
});

describe("an event's calendar file", () => {
  let eventId: string;
  beforeAll(async () => {
    const [event] = await t.db
      .insert(events)
      .values({
        title: "Beach cleanup",
        startsAt: new Date("2030-03-02T22:00:00Z"),
        endsAt: new Date("2030-03-03T00:00:00Z"),
      })
      .returning({ id: events.id });
    eventId = event!.id;
  });

  const ask = (id: string, cookie: string) =>
    calendarFile(
      new Request(`http://localhost:3000/events/${id}/calendar.ics`, {
        headers: { cookie, accept: "text/html,*/*" },
      }),
      { params: Promise.resolve({ id }) },
    );

  /** Sent to the event's page, which sends on to sign in or says it's gone. */
  function expectEventPage(response: Response, id: string) {
    expect([302, 303, 307]).toContain(response.status);
    const to = new URL(
      response.headers.get("location")!,
      "http://localhost:3000",
    );
    expect(to.pathname + to.search).toBe(`/events/${id}`);
    expect(response.headers.get("content-disposition")).toBeNull();
  }

  it("Confirm a signed-in member gets the file", async () => {
    const response = await ask(eventId, await cookieFor(EMAIL));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/calendar");
    expect(response.headers.get("content-disposition")).toContain("attachment");
  });

  it("Confirm someone with no session is sent to the event's page", async () => {
    expectEventPage(await ask(eventId, ""), eventId);
  });

  it("Confirm an ended session is sent to the event's page", async () => {
    expectEventPage(await ask(eventId, await endedCookie()), eventId);
  });

  it.each(["00000000-0000-4000-8000-00000000dead", "not-an-event"])(
    "Confirm a signed-in member asking for %s, which is no event, is sent to its page",
    async (id) => {
      expectEventPage(await ask(id, await cookieFor(EMAIL)), id);
    },
  );
});
