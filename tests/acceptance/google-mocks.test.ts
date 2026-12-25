// Acceptance tests for the mocks of Google's sign-in and of members' own Google
// calendars, which HQ serves itself on the dev site and on a developer's
// computer. These are Vitest integration tests (PGlite). HQ's own code talks to
// the mocks the way it does on the dev site, through the one place its calls
// outside go, and any call that gets past them fails.
import { symmetricEncrypt } from "better-auth/crypto";
import { addDays, addSeconds } from "date-fns";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { now, pinClock, unpinClock } from "../../server/clock.ts";
import type { Database } from "../../server/db/index.ts";
import {
  accounts,
  eventSignUps,
  events,
  featureSwitches,
  memberCalendarAdding,
  members,
  signInMethods,
} from "../../server/db/schema.ts";
import { sendEmails } from "../../server/email/send.ts";
import { clearSwitchCache } from "../../server/features/check.ts";
import {
  GOOGLE_ACCOUNT_IDS,
  GOOGLE_ACCOUNTS,
  googleAccount,
} from "../../server/google/accounts.ts";
import {
  approvalUrl,
  finishApproval,
  RETURN_ADDRESS,
} from "../../server/google/approval.ts";
import {
  ADDING_SCOPE,
  memberCopyHandlers,
  queueMemberCopy,
} from "../../server/google/member-copies.ts";
import {
  CALENDAR_SCOPES,
  loadOwnEvents,
} from "../../server/google/member-calendar.ts";
import { SIGN_IN_SCOPES } from "../../server/google/sign-in.ts";
import { googleConsentUrl } from "../../server/google/urls.ts";
import { processOutbox } from "../../server/jobs/outbox.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const SECRET = "made-up-better-auth-secret-for-tests";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const SIGN_IN_RETURN = `${HQ}/api/auth/callback/google`;
const CALENDAR_RETURN = `${HQ}/api/auth/callback/google-calendar`;
const COPY_SCOPES = [...CALENDAR_SCOPES, ADDING_SCOPE];

type Project = "internal" | "members";

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearSwitchCache();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or a mock did may have reached the network.
  if (network) expect(network).not.toHaveBeenCalled();
});

/** A fresh database with the mocks on it, and HQ set up to talk to them. */
async function world() {
  pinClock(new Date());
  const t = await createTestDb();
  open.push(t);
  const db: Database = t.db;
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
  for (const [name, value] of Object.entries(
    mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ }),
  )) {
    vi.stubEnv(name, value);
  }
  const mocks: Mocks = createMocks({
    db: () => db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);

  const client = (project: Project) => {
    const name = `GOOGLE_${project.toUpperCase()}_CLIENT`;
    return {
      client_id: process.env[`${name}_ID`]!,
      client_secret: process.env[`${name}_SECRET`]!,
    };
  };

  /** What the sign-in library sends the browser to Google with. */
  const memberAsks = (scopes: string[], redirectUri: string) =>
    new URLSearchParams({
      client_id: client("members").client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes.join(" "),
      state: "made-up-state",
      ...(redirectUri === CALENDAR_RETURN && {
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
      }),
    });

  /** What HQ sends the browser to Google with for one of its own accounts. */
  const hqAsks = (account: keyof typeof GOOGLE_ACCOUNTS, address: string) =>
    new URL(
      approvalUrl({
        state: "made-up-state",
        clientId: client("internal").client_id,
        account,
        address,
      }),
    ).searchParams;

  const screen = async (query: URLSearchParams) => {
    const shown = await mocks.googleSignIn.consent(query);
    if ("stopped" in shown) throw new Error(shown.stopped.why);
    return shown;
  };

  /** Allows on the consent page, with every box ticked but those `unticked`. */
  const allow = async (
    query: URLSearchParams,
    email: string,
    unticked: string[] = [],
  ) => {
    const { permissions } = await screen(query);
    const back = new URL(
      await mocks.googleSignIn.decide(query, {
        decision: "allow",
        email,
        allowed: permissions
          .map((p) => p.scope)
          .filter((scope) => !unticked.includes(scope)),
      }),
    );
    return back.searchParams.get("code")!;
  };

  const post = (url: string, form: Record<string, string>) =>
    mocks.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });

  const trade = (
    project: Project,
    code: string,
    redirectUri: string,
    over: Record<string, string> = {},
  ) =>
    post(TOKEN_URL, {
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      ...client(project),
      ...over,
    });

  const refresh = (project: Project, token: string) =>
    post(TOKEN_URL, {
      grant_type: "refresh_token",
      refresh_token: token,
      ...client(project),
    });

  /** Consents and trades the code: Google's answer with the tokens. */
  const tokensFor = async (
    project: Project,
    query: URLSearchParams,
    email: string,
    unticked: string[] = [],
  ) => {
    const code = await allow(query, email, unticked);
    const answer = await trade(project, code, query.get("redirect_uri")!);
    expect(answer.status).toBe(200);
    return (await answer.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope: string;
      id_token: string;
    };
  };

  const call = (token: string, url: string, method = "GET", body?: unknown) =>
    mocks.fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  /** A member who connected their Google Calendar through the consent page. */
  const calendarMember = async (scopes = COPY_SCOPES, unticked?: string[]) => {
    const email = "gwen@example.test";
    await db
      .insert(accounts)
      .values({ id: "user-gwen", name: "Gwen Test", email });
    const [member] = await db
      .insert(members)
      .values({
        firstName: "Gwen",
        lastName: "Test",
        email,
        accountId: "user-gwen",
      })
      .returning({ id: members.id });
    const tokens = await tokensFor(
      "members",
      memberAsks(scopes, CALENDAR_RETURN),
      email,
      unticked,
    );
    const seal = (data: string) => symmetricEncrypt({ key: SECRET, data });
    await db.insert(signInMethods).values({
      id: "connection-gwen",
      accountId: email,
      providerId: "google-calendar",
      userId: "user-gwen",
      accessToken: await seal(tokens.access_token),
      refreshToken: await seal(tokens.refresh_token!),
      accessTokenExpiresAt: addSeconds(now(), tokens.expires_in),
      scope: tokens.scope.split(" ").join(","),
      createdAt: now(),
      updatedAt: now(),
    });
    return { id: member!.id, email, token: tokens.access_token };
  };

  const ownEvents = (memberId: string) =>
    loadOwnEvents(db, memberId, { from: now(), to: addDays(now(), 14) });

  return {
    db,
    mocks,
    memberAsks,
    hqAsks,
    screen,
    allow,
    post,
    trade,
    refresh,
    tokensFor,
    call,
    calendarMember,
    ownEvents,
  };
}

/** What a test here gave, without HQ's own accounts, which are there from the start. */
const givenHere = async (mocks: Mocks) =>
  (await mocks.googleSignIn.connected()).filter(
    (c) => !/^hq-(sending|calendar|files)@/.test(c.email),
  );

const claimsOf = (idToken: string) =>
  JSON.parse(Buffer.from(idToken.split(".")[1]!, "base64url").toString());

it("Confirm the browser goes to the mock's consent page where the mocks are on, and to Google where they're off", () => {
  const env = { BETTER_AUTH_URL: HQ };
  expect(googleConsentUrl({ ...env, APP_MOCKS: "1" })).toBe(
    `${HQ}/test/mocks/google`,
  );
  for (const off of [env, { APP_MOCKS: "1", VERCEL_ENV: "production" }]) {
    expect(googleConsentUrl(off)).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
  }
});

describe("the mock Google sign-in", () => {
  it("Confirm the consent page shows exactly what HQ asks for, with a box for each permission only where Google shows boxes, and no password", async () => {
    const { memberAsks, hqAsks, screen } = await world();
    const cases = [
      {
        query: memberAsks(SIGN_IN_SCOPES, SIGN_IN_RETURN),
        identity: true,
        permissions: [],
        boxes: false,
      },
      {
        query: hqAsks("calendar", "chapter@example.test"),
        identity: true,
        permissions: GOOGLE_ACCOUNTS.calendar.scopes,
        boxes: true,
      },
      {
        query: memberAsks(CALENDAR_SCOPES, CALENDAR_RETURN),
        identity: false,
        permissions: CALENDAR_SCOPES,
        boxes: true,
      },
    ];
    for (const { query, identity, permissions, boxes } of cases) {
      const shown = await screen(query);
      expect(Object.keys(shown).sort()).toEqual([
        "accounts",
        "app",
        "boxes",
        "identity",
        "permissions",
      ]);
      expect(shown).toMatchObject({ identity, boxes });
      expect(shown.permissions.map((p) => p.scope)).toEqual(permissions);
      for (const { label } of shown.permissions) expect(label).toBeTruthy();
      expect(shown.app).toBeTruthy();
      expect(shown.accounts.length).toBeGreaterThan(0);
      for (const { email } of shown.accounts)
        expect(email).toMatch(/@example\.test$/);
    }
  });

  it("Confirm cancelling goes back with access_denied and no code, and nothing is given", async () => {
    const { mocks, memberAsks } = await world();
    const back = new URL(
      await mocks.googleSignIn.decide(
        memberAsks(SIGN_IN_SCOPES, SIGN_IN_RETURN),
        { decision: "cancel", email: "pat@example.test", allowed: [] },
      ),
    );
    expect(back.origin + back.pathname).toBe(SIGN_IN_RETURN);
    expect(Object.fromEntries(back.searchParams)).toEqual({
      error: "access_denied",
      state: "made-up-state",
    });
    expect(await givenHere(mocks)).toEqual([]);
  });

  it("Confirm a code works once, for a signed id token that says who signed in", async () => {
    const { mocks, memberAsks, trade, allow } = await world();
    const query = memberAsks(SIGN_IN_SCOPES, SIGN_IN_RETURN);
    const code = await allow(query, "pat@example.test");

    const first = await trade("members", code, SIGN_IN_RETURN);
    expect(first.status).toBe(200);
    const { id_token, access_token } = await first.json();
    expect(id_token.split(".")).toHaveLength(3);
    expect(id_token.split(".")[2]).toBeTruthy();
    expect(claimsOf(id_token)).toMatchObject({
      iss: "https://accounts.google.com",
      aud: query.get("client_id"),
      email: "pat@example.test",
    });
    const who = await mocks.fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      { headers: { authorization: `Bearer ${access_token}` } },
    );
    expect(await who.json()).toMatchObject({
      sub: claimsOf(id_token).sub,
      email: "pat@example.test",
      email_verified: true,
    });

    const second = await trade("members", code, SIGN_IN_RETURN);
    expect(second.status).toBe(400);
    expect(await second.json()).toEqual({ error: "invalid_grant" });
  });

  it("Confirm a wrong return address or client secret is refused", async () => {
    const { mocks, memberAsks, allow, trade } = await world();
    const elsewhere = `${HQ}/api/auth/callback/elsewhere`;
    const stopped = new URL(
      await mocks.googleSignIn.decide(memberAsks(SIGN_IN_SCOPES, elsewhere), {
        decision: "allow",
        email: "pat@example.test",
        allowed: [],
      }),
    );
    expect(`${stopped.origin}${stopped.pathname}`).toBe(googleConsentUrl());
    expect(stopped.searchParams.get("stopped")).toBe("redirect_uri_mismatch");
    expect(stopped.searchParams.has("code")).toBe(false);

    const query = memberAsks(SIGN_IN_SCOPES, SIGN_IN_RETURN);
    const other = await trade(
      "members",
      await allow(query, "pat@example.test"),
      CALENDAR_RETURN,
    );
    expect(other.status).toBe(400);
    const secret = await trade(
      "members",
      await allow(query, "pat@example.test"),
      SIGN_IN_RETURN,
      { client_secret: "not-the-secret" },
    );
    expect(secret.status).toBe(401);
    expect(await secret.json()).toEqual({ error: "invalid_client" });
  });

  it("Confirm an access token stops working after its time, and the refresh token gives one that works", async () => {
    const { memberAsks, tokensFor, refresh, call } = await world();
    const tokens = await tokensFor(
      "members",
      memberAsks(CALENDAR_SCOPES, CALENDAR_RETURN),
      "pat@example.test",
    );
    const list = `${API}/users/me/calendarList`;
    expect((await call(tokens.access_token, list)).status).toBe(200);

    pinClock(addSeconds(now(), tokens.expires_in + 1));
    expect((await call(tokens.access_token, list)).status).toBe(401);

    const fresh = await refresh("members", tokens.refresh_token!);
    expect(fresh.status).toBe(200);
    const { access_token } = await fresh.json();
    expect(access_token).not.toBe(tokens.access_token);
    expect((await call(access_token, list)).status).toBe(200);
  });

  /** What the command does with the code Google sends back. */
  const approve = (
    mocks: Mocks,
    account: "sending" | "calendar",
    address: string,
    code: string,
    clientSecret = process.env.GOOGLE_INTERNAL_CLIENT_SECRET!,
  ) =>
    finishApproval(
      {
        account,
        address,
        code,
        clientId: process.env.GOOGLE_INTERNAL_CLIENT_ID!,
        clientSecret,
      },
      { fetch: mocks.fetch, env: process.env },
    );

  it("Confirm approving one of HQ's accounts gives the value for its setting, and none for a wrong account, an unticked box or a refused client", async () => {
    const { mocks, hqAsks, allow } = await world();
    const address = "chapter@example.test";
    const code = (email: string, unticked: string[] = []) =>
      allow(hqAsks("calendar", address), email, unticked);
    expect(hqAsks("calendar", address).get("redirect_uri")).toBe(
      RETURN_ADDRESS,
    );

    expect(
      await approve(
        mocks,
        "calendar",
        address,
        await code("someone@example.test"),
      ),
    ).toEqual({ kind: "wrong-account", signedInAs: "someone@example.test" });
    const unticked = GOOGLE_ACCOUNTS.calendar.scopes[1]!;
    expect(
      await approve(
        mocks,
        "calendar",
        address,
        await code(address, [unticked]),
      ),
    ).toEqual({ kind: "missing-permission", missing: [unticked] });
    expect(
      await approve(
        mocks,
        "calendar",
        address,
        await code(address),
        "not-the-secret",
      ),
    ).toEqual({ kind: "client-refused" });

    const approved = await approve(
      mocks,
      "calendar",
      address,
      await code(address),
    );
    expect(approved).toEqual({
      kind: "approved",
      setting: "GOOGLE_CALENDAR_ACCOUNT",
      value: expect.stringMatching(/^chapter@example\.test:.+/),
      accessToken: expect.any(String),
      // Everything Google granted, for a caller to say what it ran with.
      scopes: expect.arrayContaining(GOOGLE_ACCOUNTS.calendar.scopes),
    });
  });

  it("Confirm the approved value, put in the setting, sends an email", async () => {
    const { db, mocks, hqAsks, allow } = await world();
    const address = "chapter-mail@example.test";
    const approved = await approve(
      mocks,
      "sending",
      address,
      await allow(hqAsks("sending", address), address),
    );
    if (approved.kind !== "approved") throw new Error(approved.kind);
    vi.stubEnv(approved.setting, approved.value);

    await sendEmails(
      {
        db,
        jobKey: "made-up",
        emails: [
          {
            kind: "event-reminder",
            to: { name: "Pat Test", address: "pat@example.test" },
            subject: "A made-up notice",
            text: "Made up.\n",
            html: "<p>Made up.</p>",
          },
        ],
      },
      { sleep: async () => {} },
    );
    expect(await mocks.gmail.inbox()).toEqual([
      expect.objectContaining({ subject: "A made-up notice" }),
    ]);
  });

  it("Confirm HQ's three accounts are set and work with nothing done first, and one the mock ends works again once put back", async () => {
    const { mocks, refresh } = await world();
    const listed = async () =>
      (await mocks.ownAccounts.list())
        .map((a) => `${a.account} ${a.email} ${a.works}`)
        .sort();
    const all = [
      "calendar hq-calendar@example.test true",
      "files hq-files@example.test true",
      "sending hq-sending@example.test true",
    ];
    expect(await listed()).toEqual(all);
    for (const account of GOOGLE_ACCOUNT_IDS) {
      const set = googleAccount(account)!;
      expect(
        (await refresh("internal", set.refreshToken)).status,
        account,
      ).toBe(200);
    }

    await mocks.googleSignIn.endAccess("internal", "hq-files@example.test");
    const files = googleAccount("files")!.refreshToken;
    expect((await refresh("internal", files)).status).toBe(400);
    expect(await listed()).toContain("files hq-files@example.test false");
    expect(
      (await refresh("internal", googleAccount("sending")!.refreshToken))
        .status,
    ).toBe(200);

    await mocks.ownAccounts.putBack("files");
    expect(await listed()).toEqual(all);
    expect((await refresh("internal", files)).status).toBe(200);
  });

  it("Confirm giving access back ends everything of that project for that person and nothing of the other, and a second time answers 400", async () => {
    const { mocks, memberAsks, hqAsks, tokensFor, post, refresh, call } =
      await world();
    const email = "pat@example.test";
    const signIn = await tokensFor(
      "members",
      memberAsks(SIGN_IN_SCOPES, SIGN_IN_RETURN),
      email,
    );
    const calendar = await tokensFor(
      "members",
      memberAsks(CALENDAR_SCOPES, CALENDAR_RETURN),
      email,
    );
    const internal = await tokensFor("internal", hqAsks("files", email), email);
    const given = async () =>
      (await givenHere(mocks)).map((c) => `${c.project} ${c.email}`).sort();
    expect(await given()).toEqual([`internal ${email}`, `members ${email}`]);

    const revoke = () => post(REVOKE_URL, { token: calendar.refresh_token! });
    expect((await revoke()).status).toBe(200);

    expect((await refresh("members", calendar.refresh_token!)).status).toBe(
      400,
    );
    expect(
      (
        await call(
          signIn.access_token,
          "https://openidconnect.googleapis.com/v1/userinfo",
        )
      ).status,
    ).toBe(401);
    expect((await refresh("internal", internal.refresh_token!)).status).toBe(
      200,
    );
    expect(await given()).toEqual([`internal ${email}`]);
    expect((await revoke()).status).toBe(400);
  });

  it("Confirm someone outside the organization is stopped on Google's own page for the internal project", async () => {
    const { mocks, hqAsks } = await world();
    await mocks.setFailure("google-sign-in", "outside-organization");
    const stopped = new URL(
      await mocks.googleSignIn.decide(hqAsks("files", "files@example.test"), {
        decision: "allow",
        email: "outsider@example.test",
        allowed: GOOGLE_ACCOUNTS.files.scopes,
      }),
    );
    expect(`${stopped.origin}${stopped.pathname}`).toBe(googleConsentUrl());
    expect(stopped.searchParams.get("stopped")).toBe("org_internal");
    expect(stopped.searchParams.has("code")).toBe(false);
    expect(await givenHere(mocks)).toEqual([]);
  });
});

describe("the mock of members' own calendars", () => {
  it("Confirm HQ reads a member's calendars and this week's events, and sees access ended once they end it", async () => {
    const { mocks, calendarMember, ownEvents } = await world();
    const member = await calendarMember();

    const read = await ownEvents(member.id);
    if (read.status !== "ok") throw new Error(read.status);
    expect(read.calendars).toHaveLength(4);
    expect(read.calendars.map((c) => c.name)).toEqual(
      expect.arrayContaining(["Classes", "Family", "Room bookings"]),
    );
    const classes = read.calendars.find((c) => c.name === "Classes")!;
    for (const id of [member.email, classes.id]) {
      expect(read.events.map((e) => e.calendarId)).toContain(id);
    }

    await mocks.setFailure("members-calendars", "down", { times: 1 });
    expect((await ownEvents(member.id)).status).toBe("failed");

    await mocks.googleSignIn.endAccess("members", member.email);
    expect(await ownEvents(member.id)).toEqual({ status: "access-ended" });
  });

  it("Confirm a member who unticks the events permission shows as access ended, and the mock refuses to show their events", async () => {
    const { calendarMember, ownEvents, call } = await world();
    const member = await calendarMember(CALENDAR_SCOPES, [CALENDAR_SCOPES[1]!]);

    expect(await ownEvents(member.id)).toEqual({ status: "access-ended" });
    const refused = await call(
      member.token,
      `${API}/calendars/${encodeURIComponent(member.email)}/events`,
    );
    expect(refused.status).toBe(403);
  });

  /** A member signed up for an event, with adding to their calendar on. */
  async function signedUp() {
    const w = await world();
    vi.stubEnv("APP_SWITCHES", "");
    clearSwitchCache();
    await w.db.insert(featureSwitches).values(
      ["events", "google-calendars", "calendar-adding"].map((name) => ({
        name,
        state: "everyone" as const,
      })),
    );
    const member = await w.calendarMember();
    const [event] = await w.db
      .insert(events)
      .values({
        title: "Made-up mixer",
        startsAt: addDays(now(), 3),
        endsAt: addSeconds(addDays(now(), 3), 3600),
      })
      .returning();
    await w.db
      .insert(eventSignUps)
      .values({ eventId: event!.id, memberId: member.id });
    const sync = async () => {
      await queueMemberCopy(w.db, event!.id, member.id);
      const done = await processOutbox(w.db, memberCopyHandlers());
      expect(done.failed).toBe(0);
    };
    return { ...w, member, event: event!, sync };
  }

  it("Confirm HQ adds a member's copy, changes it, brings it back after they delete it, and removes it", async () => {
    const { db, mocks, member, event, sync, ownEvents } = await signedUp();
    const live = async () =>
      (await mocks.membersCalendars.copies()).filter((c) => !c.deleted);

    await sync();
    const [added, ...others] = await live();
    expect(others).toEqual([]);
    expect(added).toMatchObject({
      email: member.email,
      title: "Made-up mixer",
    });
    expect(Date.parse(added!.start)).toBe(event.startsAt.getTime());
    const read = await ownEvents(member.id);
    if (read.status !== "ok") throw new Error(read.status);
    expect(read.events).toContainEqual(
      expect.objectContaining({
        title: "Made-up mixer",
        calendarId: member.email,
      }),
    );

    await db
      .update(events)
      .set({ title: "Renamed mixer" })
      .where(eq(events.id, event.id));
    await sync();
    expect(await live()).toEqual([
      expect.objectContaining({ id: added!.id, title: "Renamed mixer" }),
    ]);

    await mocks.membersCalendars.deleteCopy(added!.id);
    expect(await live()).toEqual([]);
    await sync();
    expect(await live()).toEqual([
      expect.objectContaining({ id: added!.id, title: "Renamed mixer" }),
    ]);

    await db
      .update(eventSignUps)
      .set({ cancelledAt: now() })
      .where(
        and(
          eq(eventSignUps.eventId, event.id),
          eq(eventSignUps.memberId, member.id),
        ),
      );
    await sync();
    expect(await live()).toEqual([]);
  });

  it("Confirm a calendar the member may only read refuses a write, and HQ adds nothing there", async () => {
    const { db, mocks, member, sync, ownEvents, call } = await signedUp();
    const read = await ownEvents(member.id);
    if (read.status !== "ok") throw new Error(read.status);
    const family = read.calendars.find((c) => c.name === "Family")!.id;

    const refused = await call(
      member.token,
      `${API}/calendars/${encodeURIComponent(family)}/events`,
      "POST",
      {
        summary: "Not allowed",
        start: { dateTime: now().toISOString() },
        end: { dateTime: addSeconds(now(), 60).toISOString() },
      },
    );
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.errors[0].reason).toMatch(
      /^(requiredAccessLevel|forbidden)$/,
    );

    await db
      .insert(memberCalendarAdding)
      .values({ memberId: member.id, googleCalendarId: family });
    await sync();
    expect(await mocks.membersCalendars.copies()).toEqual([]);
  });
});
