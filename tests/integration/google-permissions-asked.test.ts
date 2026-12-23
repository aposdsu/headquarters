import { isAPIError } from "better-auth/api";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { authOptions, createAuth } from "@/server/auth.ts";
import {
  accounts,
  featureSwitches,
  members,
  sessions,
  signInMethods,
  verifications,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
} from "@/server/google/member-calendar.ts";
import { ADDING_SCOPE } from "@/server/google/member-copies.ts";
import { SIGN_IN_PROVIDER } from "@/server/google/sign-in.ts";
import { createTestDb } from "../support/db.ts";

// What a member's own Google account is asked for, and what a request may say
// about it: signing in and connecting a calendar are separate, and each asks
// only for its own.

const BASE = "http://localhost:3000";
const EMAIL = "pat@example.test";
const PASSWORD = "a-long-made-up-password";
const SIGN_IN = ["email", "openid", "profile"];
const EXTRA = "https://www.googleapis.com/auth/calendar.readonly";

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let cookie: string;
let n = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "test-members-client");
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "test-members-secret");
  clearSwitchCache();
  t = await createTestDb();
  auth = createAuth(t.db);
  await turn("everyone", "google-sign-in", "calendar-reading");
  await turn("off", "google-calendars", "calendar-adding");
  const { id: accountId } = await createAccount(t.db, {
    email: EMAIL,
    password: PASSWORD,
    name: "Pat Rivera",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Rivera", email: EMAIL, accountId });
  cookie = "";
  const signedIn = await post("/sign-in/email", {
    email: EMAIL,
    password: PASSWORD,
  });
  expect(signedIn.status).toBe(200);
  cookie = signedIn.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await t.close();
});

async function turn(state: "everyone" | "off", ...names: string[]) {
  for (const name of names)
    await t.db
      .insert(featureSwitches)
      .values({ name, state })
      .onConflictDoUpdate({ target: featureSwitches.name, set: { state } });
  clearSwitchCache();
}

const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        // A new address each time, so no limit answers in place of the endpoint.
        "x-forwarded-for": `198.51.100.${++n}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );

const ways = {
  "signing in": ["/sign-in/social", SIGN_IN_PROVIDER, "/"],
  "connecting Google sign-in": [
    "/link-social",
    SIGN_IN_PROVIDER,
    "/settings/account",
  ],
  "connecting a calendar": [
    "/link-social",
    CALENDAR_PROVIDER,
    "/settings/google-calendar",
  ],
} as const;
type Way = keyof typeof ways;

/** Starts one of them as the app does, with anything `added` to the request. */
async function start(way: Way, added: Record<string, unknown> = {}) {
  const [path, provider, callbackURL] = ways[way];
  const body = { provider, callbackURL, ...added };
  if (path === "/sign-in/social") return post(path, body);
  // The connect buttons are forms, which the app's own server carries out.
  return auth.api
    .linkSocialAccount({
      headers: new Headers({ cookie, origin: BASE }),
      body,
      asResponse: true,
    })
    .catch((error: unknown) => {
      if (!isAPIError(error)) throw error;
      return new Response(null, { status: error.statusCode });
    });
}

/** The permissions Google's screen would ask for. */
async function asked(response: Response) {
  expect(response.status).toBe(200);
  const { url } = (await response.json()) as { url: string };
  const google = new URL(url);
  expect(google.origin).toBe("https://accounts.google.com");
  return google.searchParams.get("scope")!.split(" ").sort();
}
async function startsNothing(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(await response.text()).not.toContain("accounts.google.com");
}

it.each(["signing in", "connecting Google sign-in"] as const)(
  "asks only for openid, email and profile when %s",
  async (way) => {
    expect(await asked(await start(way))).toEqual(SIGN_IN);
    if (way === "signing in") {
      cookie = "";
      expect(await asked(await start(way))).toEqual(SIGN_IN);
    }
  },
);

/** What the app's own requests never send. */
const EXTRAS: Record<string, unknown> = {
  scopes: [EXTRA],
  additionalParams: { hd: "example.org" },
  additionalData: { requestSignUp: true },
  loginHint: "sam@example.test",
  requestSignUp: true,
  newUserCallbackURL: "/",
  disableRedirect: true,
  idToken: { token: "a.b.c", accessToken: "access" },
  providerId: SIGN_IN_PROVIDER,
  anythingElse: "x",
};

it.each(
  (Object.keys(ways) as Way[]).flatMap((way) =>
    Object.keys(EXTRAS).map((field) => [way, field] as const),
  ),
)("refuses %s with %s in the request", async (way, field) => {
  await turn("everyone", "google-calendars", "calendar-adding");
  await startsNothing(await start(way, { [field]: EXTRAS[field] }), 400);
});

it.each(
  (Object.keys(ways) as Way[]).flatMap((way) =>
    ["callbackURL", "errorCallbackURL"].map((field) => [way, field] as const),
  ),
)(
  "goes back only to one of the app's own pages: %s, %s",
  async (way, field) => {
    for (const elsewhere of [
      "https://example.org/",
      "//example.org/",
      "//",
      "///",
      "/\t/",
      "/%09/",
      "/%2F/",
      "/\\example.org/",
      "/.//example.org/",
      "/\t/example.org/",
      "javascript:alert(1)",
      "settings/account",
      "/api/auth/sign-out",
      "/api",
      "/%61pi/auth/sign-out",
      "/%2561pi/auth/sign-out",
      "/%252561pi/auth/sign-out",
      "/API/auth/sign-out",
      "/settings/../api/auth/sign-out",
      "/settings/%2e%2e/api/auth/sign-out",
      "/settings/%252e%252e/api/auth/sign-out",
      "/./api/auth/sign-out",
      "/%2fapi/auth/sign-out",
      "/%5capi/auth/sign-out",
      "/%2F%2Fexample.org/",
      "/%5cexample.org",
      "/%",
      `${BASE}/settings/account`,
      ["/"],
      null,
    ]) {
      const response = await start(way, { [field]: elsewhere });
      expect([400, 403], String(elsewhere)).toContain(response.status);
      expect(await response.text()).not.toContain("accounts.google.com");
    }
    for (const page of [
      "/",
      "/settings?from=/api/a%2Fb",
      "/members/a%20b",
      "/apiary",
    ])
      expect(await asked(await start(way, { [field]: page }))).not.toHaveLength(
        0,
      );
  },
);

it("asks to add events only when connecting a calendar, and only while adding is on", async () => {
  const adding = { scopes: [ADDING_SCOPE] };
  expect(await asked(await start("connecting a calendar"))).toEqual(
    [...CALENDAR_SCOPES].sort(),
  );
  await startsNothing(await start("connecting a calendar", adding), 400);

  await turn("everyone", "google-calendars", "calendar-adding");
  expect(await asked(await start("connecting a calendar", adding))).toEqual(
    [...CALENDAR_SCOPES, ADDING_SCOPE].sort(),
  );
  await startsNothing(await start("signing in", adding), 400);
  await startsNothing(await start("connecting Google sign-in", adding), 400);
});

it("starts nothing with Google while its switch is off", async () => {
  await turn("off", "google-sign-in", "calendar-reading");
  for (const way of Object.keys(ways) as Way[])
    await startsNothing(await start(way), 404);
});

it("makes no account for someone the chapter hasn't invited", async () => {
  cookie = "";
  const started = await start("signing in", { errorCallbackURL: "/" });
  const { url } = (await started.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  vi.stubGlobal("fetch", async (input: string | URL | Request) =>
    String(input instanceof Request ? input.url : input).includes("/token")
      ? Response.json({
          access_token: "at",
          token_type: "Bearer",
          expires_in: 3600,
        })
      : Response.json({
          sub: "a-stranger",
          email: "stranger@example.test",
          email_verified: true,
          name: "Sam Stranger",
        }),
  );
  const back = await auth.handler(
    new Request(
      `${BASE}/api/auth/callback/${SIGN_IN_PROVIDER}?${new URLSearchParams({ state, code: "c" })}`,
      {
        headers: {
          "x-forwarded-for": `198.51.100.${++n}`,
          cookie: started.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .join("; "),
        },
      },
    ),
  );
  expect(back.headers.get("location")).toMatch(/^\/\?error=signup_disabled/);
  expect(back.headers.getSetCookie().join()).not.toContain("session_token");
  expect((await t.db.select().from(accounts)).map((a) => a.email)).toEqual([
    EMAIL,
  ]);
  expect(await t.db.select().from(members)).toHaveLength(1);
});

it("takes a page's address of an ordinary length, and answers at once to any other", async () => {
  const page = `/members?${"q".repeat(1_900)}`;
  expect(
    await asked(await start("signing in", { callbackURL: page })),
  ).not.toHaveLength(0);
  for (const long of [
    `/%${"25".repeat(50_000)}`,
    `/${"a/".repeat(50_000)}`,
    `/?${"q".repeat(100_000)}`,
  ])
    for (const field of ["callbackURL", "errorCallbackURL"]) {
      const from = performance.now();
      await startsNothing(await start("signing in", { [field]: long }), 400);
      expect(performance.now() - from).toBeLessThan(1_000);
    }
});

// ---- coming back from Google -----------------------------------------------------

const CALENDAR_ADDRESS = "pat.calendar@example.org";

/** Google, giving whoever comes the sign-in and the calendar Pat has there. */
function google() {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/token"))
      return Response.json({
        access_token: "at",
        refresh_token: "rt",
        token_type: "Bearer",
        expires_in: 3600,
        scope: [...SIGN_IN, ...CALENDAR_SCOPES].join(" "),
      });
    if (url.includes("/calendarList"))
      return Response.json({
        items: [{ id: CALENDAR_ADDRESS, primary: true }],
      });
    return Response.json({
      sub: "pats-google-id",
      email: EMAIL,
      email_verified: true,
      name: "Pat Rivera",
    });
  });
}

const cookiesIn = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/** Comes back from Google to `provider`'s address, after what `started` began. */
async function comeBack(started: Response, provider: string) {
  const { url } = (await started.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  return auth.handler(
    new Request(
      `${BASE}/api/auth/callback/${provider}?${new URLSearchParams({ state, code: "c" })}`,
      {
        headers: {
          "x-forwarded-for": `198.51.100.${++n}`,
          cookie: [cookie, cookiesIn(started)].filter(Boolean).join("; "),
        },
      },
    ),
  );
}

/** The ways in the member has, by provider. */
const connections = async () =>
  (await t.db.select().from(signInMethods)).map((m) => m.providerId).sort();
const sessionCount = async () => (await t.db.select().from(sessions)).length;

async function connect(way: Way) {
  const back = await comeBack(await start(way), ways[way][1]);
  expect(back.headers.get("location")).toBe(ways[way][2]);
}

it("connects Google sign-in, connects a calendar, and signs in with Google", async () => {
  google();
  await connect("connecting Google sign-in");
  await connect("connecting a calendar");
  expect(await connections()).toEqual([
    "credential",
    SIGN_IN_PROVIDER,
    CALENDAR_PROVIDER,
  ]);

  cookie = "";
  const before = await sessionCount();
  const back = await comeBack(await start("signing in"), SIGN_IN_PROVIDER);
  expect(back.headers.get("location")).toBe("/");
  expect(cookiesIn(back)).toContain("session_token");
  expect(await sessionCount()).toBe(before + 1);
});

it.each(
  (
    [
      ["signing in", CALENDAR_PROVIDER],
      ["connecting Google sign-in", CALENDAR_PROVIDER],
      ["connecting a calendar", SIGN_IN_PROVIDER],
    ] as const
  ).flatMap(([way, other]) =>
    [false, true].map((both) => [way, other, both] as const),
  ),
)(
  "finishes %s only as the kind it started as, not as %s (both connected before: %s)",
  async (way, other, both) => {
    google();
    if (both) {
      await connect("connecting Google sign-in");
      await connect("connecting a calendar");
    }
    const kept = await t.db.select().from(signInMethods);
    const before = await sessionCount();
    if (way === "signing in") cookie = "";
    const back = await comeBack(
      await start(way, { errorCallbackURL: "/settings" }),
      other,
    );
    expect(back.headers.get("location")).toMatch(/^\/settings\?error=/);
    expect(cookiesIn(back)).not.toContain("session_token");
    expect(await sessionCount()).toBe(before);
    expect(await t.db.select().from(signInMethods)).toEqual(kept);
  },
);

it("connects no calendar once calendars are switched off", async () => {
  google();
  const started = await start("connecting a calendar");
  await turn("off", "calendar-reading");
  const back = await comeBack(started, CALENDAR_PROVIDER);
  expect(back.status).toBe(404);
  expect(await connections()).toEqual(["credential"]);
});

it("signs nobody in with a calendar", async () => {
  google();
  await connect("connecting a calendar");
  cookie = "";
  const before = await sessionCount();
  const started = await start("signing in");
  await t.db.update(verifications).set({
    value: sql`jsonb_set(${verifications.value}::jsonb, '{serverContext}', ${JSON.stringify({ startedFor: CALENDAR_PROVIDER })}::jsonb)::text`,
  });
  const back = await comeBack(started, CALENDAR_PROVIDER);
  expect(cookiesIn(back)).not.toContain("session_token");
  expect(await sessionCount()).toBe(before);
});

// ---- the addresses the app's sign-in answers -------------------------------------

/** The ones the app's pages, emails and Google use. */
const SERVED = [
  "GET /error",
  "GET /ok",
  "GET /reset-password/:token",
  "GET /two-step/challenge",
  "GET, POST /callback/:id",
  "GET, POST /get-session",
  "POST /change-password",
  "POST /request-password-reset",
  "POST /reset-password",
  "POST /sign-in/email",
  "POST /sign-in/social",
  "POST /sign-out",
  "POST /two-factor/disable",
  "POST /two-factor/enable",
  "POST /two-factor/generate-backup-codes",
  "POST /two-factor/send-otp",
  "POST /two-factor/verify-backup-code",
  "POST /two-factor/verify-otp",
  "POST /two-factor/verify-totp",
  "POST /two-step/change",
  "POST /two-step/change/verify",
  "POST /two-step/setup",
];

it("answers only at addresses, and in ways, that were decided on", () => {
  const off: string[] = authOptions(t.db).disabledPaths;
  const all = Object.values(auth.api).flatMap((endpoint) => {
    const { path, options } = endpoint as {
      path?: string;
      options?: { method?: string | string[] };
    };
    return path === undefined
      ? []
      : [{ path, ways: [options?.method ?? "*"].flat().sort().join(", ") }];
  });
  // A new one: add it to SERVED if a page uses it, or else to disabledPaths.
  expect(
    all
      .filter(({ path }) => !off.includes(path))
      .map(({ path, ways }) => `${ways} ${path}`)
      .sort(),
  ).toEqual(SERVED);
  // Each is off by its exact text, so none can have a part that changes.
  expect(off.filter((path) => /[:*]/.test(path))).toEqual([]);
  const known = all.map(({ path }) => path);
  expect(off.filter((path) => !known.includes(path))).toEqual([]);
});

it("answers at none of the others", async () => {
  google();
  await connect("connecting a calendar");
  const connection = (await t.db.select().from(signInMethods)).find(
    (m) => m.providerId === CALENDAR_PROVIDER,
  )!;
  const answered: string[] = [];
  for (const path of authOptions(t.db).disabledPaths) {
    const letter = path.charCodeAt(1).toString(16);
    for (const written of [
      path,
      `${path}/`,
      `/${path}`,
      `/%${letter}${path.slice(2)}`,
      `/x/..${path}`,
      path.toUpperCase(),
    ])
      for (const method of ["GET", "POST"])
        for (const who of [cookie, ""]) {
          const response = await auth.handler(
            new Request(
              `${BASE}/api/auth${written}?accountId=${connection.id}`,
              {
                method,
                headers: {
                  "content-type": "application/json",
                  origin: BASE,
                  "x-forwarded-for": `198.51.${100 + (++n >> 8)}.${n & 255}`,
                  cookie: who,
                },
                body:
                  method === "POST"
                    ? JSON.stringify({ accountId: connection.id })
                    : undefined,
              },
            ),
          );
          if (response.status !== 404)
            answered.push(`${method} ${written}: ${response.status}`);
        }
  }
  expect(answered).toEqual([]);
});

it("never signs in with a calendar connection", async () => {
  await startsNothing(
    await post("/sign-in/social", {
      provider: CALENDAR_PROVIDER,
      callbackURL: "/",
    }),
    404,
  );
});
