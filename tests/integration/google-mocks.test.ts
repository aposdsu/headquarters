import { verify } from "node:crypto";
import { addDays, addMinutes } from "date-fns";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as decideRoute } from "@/app/test/mocks/google/decide/route.ts";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { members, signInMethods } from "@/server/db/schema.ts";
import {
  GOOGLE_ACCOUNT_IDS,
  GOOGLE_ACCOUNTS,
  googleAccount,
  googleAddress,
} from "@/server/google/accounts.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
  loadOwnEvents,
  primaryCalendarUser,
} from "@/server/google/member-calendar.ts";
import { ADDING_SCOPE } from "@/server/google/member-copies.ts";
import { tradeMembersCode } from "@/server/google/members-code.ts";
import { SIGN_IN_PROVIDER } from "@/server/google/sign-in.ts";
import { FAILURES, type FailureOf } from "@/server/mocks/failures.ts";
import { signingKey } from "@/server/mocks/google-sign-in.ts";
import { createMocks, type Mocks } from "@/server/mocks/index.ts";
import { mockSettings } from "@/server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

// The mocks of Google sign-in and of members' own calendars, beside what their
// acceptance tests cover: the whole way round through the sign-in library, as a
// member's browser goes, and each failure that can be set.

const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("@/server/mocks/here.ts", () => ({ hqMocks: () => onHand.mocks }));

const HQ = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const EMAIL = "pat.kim@example.test";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const RETURN = `${HQ}/api/auth/callback/google-calendar`;

let t: Awaited<ReturnType<typeof createTestDb>>;
let mocks: Mocks;

beforeEach(async () => {
  pinClock(new Date());
  t = await createTestDb();
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_SECRET", "made-up-better-auth-secret-for-tests");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  for (const [name, value] of Object.entries(
    mockSettings({ BETTER_AUTH_URL: HQ }),
  ))
    vi.stubEnv(name, value);
  mocks = createMocks({
    db: () => t.db,
    pause: async () => {},
    callHQ: async () => new Response(null),
  });
  onHand.mocks = mocks;
  vi.stubGlobal("fetch", () => {
    throw new Error("A call left HQ.");
  });
});
afterEach(async () => {
  await mocks.settled();
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await t.close();
});

const cookiesOf = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

/** A member signed in with their password, whose browser then goes to Google. */
async function browser() {
  const auth = createAuth(t.db);
  const { id } = await createAccount(t.db, {
    email: EMAIL,
    password: PASSWORD,
    name: "Pat Kim",
  });
  const [member] = await t.db
    .insert(members)
    .values({
      firstName: "Pat",
      lastName: "Kim",
      email: EMAIL,
      accountId: id,
    })
    .returning();
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${HQ}/api/auth/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: HQ },
        body: JSON.stringify(body),
      }),
    );
  const session = cookiesOf(
    (await post("sign-in/email", { email: EMAIL, password: PASSWORD })).headers,
  );

  /** Answers the mock's consent page, and opens the address that leads to. */
  async function through(
    consentPage: string,
    cookie: string,
    answer: { email?: string; decision?: string; untick?: string[] } = {},
  ) {
    const query = new URL(consentPage).searchParams;
    const asked = mocks.googleSignIn.consent(query);
    if ("stopped" in asked) throw new Error(asked.stopped.error);
    const form = new FormData();
    form.set("asked", query.toString());
    form.set("decision", answer.decision ?? "allow");
    form.set("another", answer.email ?? EMAIL);
    for (const { scope } of asked.permissions)
      if (!answer.untick?.includes(scope)) form.append("allowed", scope);
    const chosen = await decideRoute(
      new Request(`${HQ}/test/mocks/google/decide`, {
        method: "POST",
        body: form,
      }),
    );
    expect(chosen.status).toBe(303);
    const back = chosen.headers.get("location")!;
    const landed = await auth.handler(
      new Request(back, { headers: { cookie } }),
    );
    return { back, landed, at: landed.headers.get("location") };
  }

  async function connect(
    provider: string,
    answer?: Parameters<typeof through>[2],
    scopes?: string[],
  ) {
    const { headers, response } = await auth.api.linkSocialAccount({
      headers: new Headers({ cookie: session, origin: HQ }),
      body: {
        provider,
        callbackURL: "/ok",
        errorCallbackURL: "/no",
        ...(scopes && { scopes }),
      },
      returnHeaders: true,
    });
    return through(response.url, `${session}; ${cookiesOf(headers)}`, answer);
  }

  async function signInWithGoogle() {
    const started = await post("sign-in/social", {
      provider: SIGN_IN_PROVIDER,
      callbackURL: "/ok",
      errorCallbackURL: "/no",
    });
    const { url } = await started.json();
    return through(url, cookiesOf(started.headers));
  }

  const connection = async (provider: string) =>
    (
      await t.db
        .select()
        .from(signInMethods)
        .where(eq(signInMethods.providerId, provider))
    )[0];

  return { memberId: member!.id, connect, signInWithGoogle, connection };
}

const post = (url: string, form: Record<string, string>) =>
  mocks.fetch(url, { method: "POST", body: new URLSearchParams(form) });
const client = (project: "INTERNAL" | "MEMBERS") => ({
  client_id: process.env[`GOOGLE_${project}_CLIENT_ID`]!,
  client_secret: process.env[`GOOGLE_${project}_CLIENT_SECRET`]!,
});

const ALL = [...CALENDAR_SCOPES, ADDING_SCOPE];
const asks = (extra: Record<string, string> = {}) =>
  new URLSearchParams({
    client_id: client("MEMBERS").client_id,
    redirect_uri: RETURN,
    scope: ALL.join(" "),
    state: "s",
    access_type: "offline",
    ...extra,
  });

/** Tokens for a member's calendars, straight from the mock. */
async function tokens(query = asks(), extra: Record<string, string> = {}) {
  const back = await mocks.googleSignIn.decide(query, {
    decision: "allow",
    email: EMAIL,
    allowed: ALL,
  });
  const answer = await post(TOKEN_URL, {
    grant_type: "authorization_code",
    code: new URL(back).searchParams.get("code")!,
    redirect_uri: RETURN,
    ...client("MEMBERS"),
    ...extra,
  });
  return { status: answer.status, ...(await answer.json()) };
}
const refresh = async (refresh_token: string) =>
  (
    await post(TOKEN_URL, {
      grant_type: "refresh_token",
      refresh_token,
      ...client("MEMBERS"),
    })
  ).status;

describe("the way round through the sign-in library", () => {
  it("connects a member's Google and signs them in with it, and refuses another address", async () => {
    const person = await browser();
    expect((await person.signInWithGoogle()).at).toContain("/no");
    const other = await person.connect(SIGN_IN_PROVIDER, {
      email: "someone.else@example.test",
    });
    expect(other.at).toContain("email_does_not_match");
    expect(await person.connection(SIGN_IN_PROVIDER)).toBeUndefined();

    expect((await person.connect(SIGN_IN_PROVIDER)).at).toMatch(/\/ok$/);
    expect(await person.connection(SIGN_IN_PROVIDER)).toBeDefined();
    const { landed, at } = await person.signInWithGoogle();
    expect(at).toMatch(/\/ok$/);
    expect(cookiesOf(landed.headers)).toMatch(/session_token=[^;\s]+/);
  });

  it("connects a member's calendars, with a box unticked and when they say no", async () => {
    const person = await browser();
    const no = await person.connect(CALENDAR_PROVIDER, { decision: "cancel" });
    expect(no.at).toContain("error=access_denied");

    await person.connect(CALENDAR_PROVIDER, { untick: [CALENDAR_SCOPES[1]!] });
    expect(await loadOwnEvents(t.db, person.memberId, null)).toEqual({
      status: "access-ended",
    });
    // Connecting again with every box ticked puts it right.
    const yes = await person.connect(CALENDAR_PROVIDER, {}, [ADDING_SCOPE]);
    expect(yes.at).toMatch(/\/ok$/);
    const row = await person.connection(CALENDAR_PROVIDER);
    expect(row!.accountId).toBe(EMAIL);
    expect(row!.scope).toContain(ADDING_SCOPE);
    expect(await loadOwnEvents(t.db, person.memberId, null)).toMatchObject({
      status: "ok",
    });
  });

  it.each(["code-refused", "wrong-secret", "down", "answer-lost"] as const)(
    "goes back with an error when trading the code fails: %s",
    async (failure) => {
      const person = await browser();
      await mocks.setFailure("google-sign-in", failure, { times: 1 });
      expect((await person.connect(SIGN_IN_PROVIDER)).at).toContain(
        "/no?error=",
      );
      expect(await person.connection(SIGN_IN_PROVIDER)).toBeUndefined();
    },
  );

  it("says which refusal it was, with Google's code and nothing else it said", async () => {
    await expect(
      tradeMembersCode({ code: "used", redirectURI: RETURN }),
    ).rejects.toThrow(/^Google answered 400 \(invalid_grant\)\.$/);
  });

  it("takes only an address Google vouches for", async () => {
    const person = await browser();
    const connected = async (failure: FailureOf<"google-sign-in">) => {
      await mocks.setFailure("google-sign-in", failure);
      return (await person.connect(SIGN_IN_PROVIDER)).at;
    };
    expect(await connected("address-not-verified")).toContain("/no");
    expect(await connected("verified-missing")).toContain("/no");
    expect(await connected("verified-as-text")).toMatch(/\/ok$/);
  });
});

describe("Google sign-in", () => {
  const STOPS = Object.keys(FAILURES["google-sign-in"]).filter((name) =>
    FAILURES["google-sign-in"][name as FailureOf<"google-sign-in">].startsWith(
      "Stopped",
    ),
  ) as FailureOf<"google-sign-in">[];

  it.each(STOPS)("stops the person on its own page: %s", async (failure) => {
    await mocks.setFailure("google-sign-in", failure, { times: 1 });
    const answer = { decision: "allow", email: EMAIL, allowed: ALL } as const;
    const next = new URL(await mocks.googleSignIn.decide(asks(), answer));
    expect(next.pathname).toBe("/test/mocks/google");
    expect(mocks.googleSignIn.consent(next.searchParams)).toMatchObject({
      stopped: { error: next.searchParams.get("stopped") },
    });
    expect(
      (await mocks.googleSignIn.connected()).map(({ email }) => email),
    ).not.toContain(EMAIL);
    // The next time goes on as usual.
    expect(await mocks.googleSignIn.decide(asks(), answer)).toContain(RETURN);
  });

  it("never sends the browser anywhere but HQ, or takes a real address", async () => {
    const away = asks({ redirect_uri: "https://elsewhere.example.org/" });
    expect(mocks.googleSignIn.consent(away)).toMatchObject({
      stopped: { error: "redirect_uri_mismatch" },
    });
    expect(
      mocks.googleSignIn.consent(asks({ client_id: "someone-elses" })),
    ).toMatchObject({ stopped: { error: "invalid_client" } });
    await expect(
      mocks.googleSignIn.decide(asks(), {
        decision: "allow",
        email: "pat@example.org",
        allowed: ALL,
      }),
    ).rejects.toThrow("made-up address");
  });

  it("signs the id token, and ties a code to who asked for it", async () => {
    const query = asks({ scope: `openid email ${ALL.join(" ")}`, nonce: "n" });
    const { id_token } = await tokens(query);
    const [head, payload, signature] = id_token.split(".");
    const isSigned = verify(
      "RSA-SHA256",
      Buffer.from(`${head}.${payload}`),
      signingKey(),
      Buffer.from(signature, "base64url"),
    );
    expect(isSigned).toBe(true);
    expect(JSON.parse(Buffer.from(payload, "base64url").toString()).nonce).toBe(
      "n",
    );

    // The example pair in the standard for it.
    const challenged = asks({
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    });
    expect((await tokens(challenged)).status).toBe(400);
    const code_verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect((await tokens(challenged, { code_verifier })).status).toBe(200);
  });

  it("ends access given back a minute later when told to, and new access then lasts", async () => {
    const first = await tokens();
    await mocks.setFailure("google-sign-in", "ends-late", { times: 1 });
    await post(REVOKE_URL, { token: first.refresh_token });
    expect(await refresh(first.refresh_token)).toBe(200);
    const second = await tokens();
    pinClock(addMinutes(now(), 2));
    expect(await refresh(first.refresh_token)).toBe(400);
    expect(await refresh(second.refresh_token)).toBe(200);
  });

  it("stops the oldest refresh token past a hundred, and one unused for six months", async () => {
    const first = await tokens();
    pinClock(addMinutes(now(), 1));
    const second = await tokens();
    for (let i = 0; i < 99; i++) await tokens();
    expect(await refresh(first.refresh_token)).toBe(400);
    expect(await refresh(second.refresh_token)).toBe(200);
    pinClock(addDays(now(), 184));
    expect(await refresh(second.refresh_token)).toBe(400);
  });

  it("has HQ's own accounts working from the start, ends one's access and gives it back", async () => {
    const works = async () =>
      (
        await post(TOKEN_URL, {
          grant_type: "refresh_token",
          refresh_token: googleAccount("sending")!.refreshToken,
          ...client("INTERNAL"),
        })
      ).status;
    expect(await works()).toBe(200);
    expect(await mocks.googleSignIn.connected()).toEqual(
      expect.arrayContaining(
        GOOGLE_ACCOUNT_IDS.map((account) => ({
          project: "internal",
          email: googleAddress(account),
          scopes: GOOGLE_ACCOUNTS[account].scopes,
        })),
      ),
    );
    const sending = async () => (await mocks.ownAccounts.list())[0];
    expect(await sending()).toMatchObject({ account: "sending", works: true });

    await mocks.googleSignIn.endAccess("internal", googleAddress("sending")!);
    expect(await works()).toBe(400);
    expect(await sending()).toMatchObject({ works: false });
    await mocks.ownAccounts.putBack("sending");
    expect(await works()).toBe(200);
    expect(await sending()).toMatchObject({ works: true });
  });
});

describe("a member's calendars", () => {
  const read = (memberId: string) =>
    loadOwnEvents(
      t.db,
      memberId,
      { from: now(), to: addDays(now(), 7) },
      { timeoutMs: 1_500 },
    );

  it.each([
    ["refused", "failed"],
    ["permission-missing", "failed"],
    ["access-ended", "access-ended"],
    ["sign-in-refused", "access-ended"],
    ["too-many", "failed"],
    ["use-limit", "failed"],
    ["down", "failed"],
    ["slow", "failed"],
    ["one-forbidden", "ok"],
    ["one-gone", "ok"],
    ["one-slow", "failed"],
    ["calendar-deleted", "ok"],
    ["more-calendars", "ok"],
    ["empty-page", "ok"],
  ] as const)("plays %s, which HQ reads as %s", async (failure, status) => {
    const person = await browser();
    await person.connect(CALENDAR_PROVIDER);
    await mocks.setFailure("members-calendars", failure);
    const seen = await read(person.memberId);
    expect(seen.status).toBe(status);
    if (seen.status !== "ok") return;
    if (failure === "calendar-deleted")
      expect(seen.calendars.map((c) => c.name)).not.toContain("Classes");
    if (failure.startsWith("one-")) {
      const titles = seen.events.map((e) => e.title);
      expect(titles).toContain("Shift at the library");
      expect(titles).not.toContain("Family dinner");
    }
    // Nothing on a later page is left out.
    if (failure === "more-calendars") expect(seen.calendars).toHaveLength(4);
    if (failure === "empty-page")
      expect(seen.events.map((e) => e.title)).toContain("Shift at the library");
  });

  it.each([
    ["their main one can't be found", { status: 404 }, "failed"],
    [
      "its pages never end",
      { page: { items: [], nextPageToken: "more" } },
      "failed",
    ],
  ] as const)("fails the read when %s", async (_, answer, status) => {
    const person = await browser();
    await person.connect(CALENDAR_PROVIDER);
    let asked = 0;
    const seen = await loadOwnEvents(
      t.db,
      person.memberId,
      { from: now(), to: addDays(now(), 7) },
      {
        fetch: async (input, init) => {
          const url = String(input);
          if (!url.includes(`/calendars/${encodeURIComponent(EMAIL)}/events`))
            return mocks.fetch(url, init);
          asked++;
          return "page" in answer
            ? Response.json(answer.page)
            : new Response("{}", { status: answer.status });
        },
      },
    );
    expect(seen.status).toBe(status);
    expect(asked).toBeLessThanOrEqual(20);
  });

  it("connects someone whose main calendar is on a later page of their list", async () => {
    const list = [
      { id: "other", primary: false },
      { id: EMAIL, primary: true },
    ];
    const user = await primaryCalendarUser("made-up-token", {
      fetch: async (input) => {
        const at = Number(new URL(String(input)).searchParams.get("pageToken"));
        return Response.json({
          items: [list[at]],
          ...(at === 0 && { nextPageToken: "1" }),
        });
      },
    });
    expect(user?.email).toBe(EMAIL);
  });

  const call = async (path: string, init: RequestInit = {}, token?: string) => {
    token ??= (await tokens()).access_token as string;
    return mocks.fetch(`${API}/${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}` },
    });
  };
  const mine = `calendars/${encodeURIComponent(EMAIL)}/events`;
  const event = {
    summary: "Made up",
    start: { date: "2027-03-14" },
    end: { date: "2027-03-15" },
  };
  const sending = (method: string, body: object) => ({
    method,
    body: JSON.stringify(body),
  });

  it("answers writes as Google does: an ID once, a deleted one gone, and a bad one refused", async () => {
    const { access_token } = await tokens();
    const at = async (path: string, init?: RequestInit) =>
      (await call(path, init, access_token)).status;
    const one = { id: "abc123", ...event };
    expect(await at(`${mine}/abc123`, sending("PUT", one))).toBe(404);
    expect(await at(`${mine}/abc123`, { method: "DELETE" })).toBe(404);
    expect(await at(mine, sending("POST", one))).toBe(200);
    expect(await at(mine, sending("POST", one))).toBe(409);
    expect(await at(`${mine}/abc123`, { method: "DELETE" })).toBe(204);
    expect(await at(`${mine}/abc123`, { method: "DELETE" })).toBe(410);
    expect(await at(mine, sending("POST", one))).toBe(409);
    expect(await at(`${mine}/abc123`, sending("PUT", one))).toBe(200);
    expect(await at(mine, sending("POST", { ...event, id: "wxyz!" }))).toBe(
      400,
    );
    expect(await at(mine, sending("POST", { summary: "No time" }))).toBe(400);
    expect(await at("calendars/not-theirs/events", sending("POST", one))).toBe(
      404,
    );
    // Kept, though the answer never came.
    await mocks.setFailure("members-calendars", "answer-lost", { times: 1 });
    await expect(
      at(mine, sending("POST", { ...event, id: "lost1" })),
    ).rejects.toThrow("fetch failed");
    expect(await at(mine, sending("POST", { ...event, id: "lost1" }))).toBe(
      409,
    );
  });

  it("gives its lists page by page, and only busy times where that's all they may see", async () => {
    const { access_token } = await tokens();
    const get = async (path: string) =>
      (await call(path, {}, access_token)).json();
    const seen: { id: string; accessRole: string }[] = [];
    let pageToken = "";
    do {
      const page = await get(
        `users/me/calendarList?maxResults=3&pageToken=${pageToken}`,
      );
      seen.push(...page.items);
      pageToken = page.nextPageToken;
    } while (pageToken);
    expect(seen.map((c) => c.accessRole)).toEqual([
      "owner",
      "owner",
      "reader",
      "freeBusyReader",
    ]);
    // A week the clocks change in still has each thing once, at its own hour.
    const week =
      "singleEvents=true&timeMin=2027-03-13T08:00:00Z&timeMax=2027-03-20T07:00:00Z";
    const [own, , family, rooms] = seen.map(
      (c) => `calendars/${encodeURIComponent(c.id)}/events?${week}`,
    );
    expect(
      (await get(family!)).items.map((e: typeof event) => e.start),
    ).toEqual([
      { dateTime: "2027-03-15T01:00:00.000Z", timeZone: "America/Los_Angeles" },
    ]);
    expect((await get(own!)).items).toHaveLength(3);
    const [busy] = (await get(rooms!)).items;
    expect(busy).not.toHaveProperty("summary");

    await mocks.setFailure("members-calendars", "empty-page", { times: 1 });
    const empty = await get(own!);
    expect(empty.items).toEqual([]);
    const next = await get(`${own}&pageToken=${empty.nextPageToken}`);
    expect(next.items).toHaveLength(3);
    const backwards = `${mine}?singleEvents=true&timeMin=2027-03-20T00:00:00Z&timeMax=2027-03-13T00:00:00Z`;
    expect((await call(backwards, {}, access_token)).status).toBe(400);
  });

  it("answers too fast past 600 calls in a minute", async () => {
    const { access_token } = await tokens();
    const list = async () =>
      (await call("users/me/calendarList", {}, access_token)).status;
    for (let i = 0; i < 600; i++) expect(await list()).toBe(200);
    expect(await list()).toBe(403);
    pinClock(addMinutes(now(), 2));
    expect(await list()).toBe(200);
  });
});
