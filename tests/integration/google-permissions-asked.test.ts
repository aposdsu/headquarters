import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import { featureSwitches, members } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
} from "@/server/google/member-calendar.ts";
import { ADDING_SCOPE } from "@/server/google/member-copies.ts";
import { SIGN_IN_PROVIDER } from "@/server/google/sign-in.ts";
import { createTestDb } from "../support/db.ts";

// What a member's own Google account is asked for: signing in and connecting
// a calendar are separate, and each asks only for its own.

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

/** Starts one of them, with anything `added` to the request. */
function start(way: Way, added: Record<string, unknown> = {}) {
  const [path, provider, callbackURL] = ways[way];
  return post(path, { provider, callbackURL, ...added });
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

it.each(
  (Object.keys(ways) as Way[]).flatMap((way) =>
    (
      [
        ["a permission", { scopes: [EXTRA] }],
        ["one permission more", { scopes: ["email", EXTRA] }],
        ["an address parameter", { additionalParams: { hd: "example.org" } }],
        ["who to sign in as", { loginHint: "sam@example.test" }],
      ] as const
    ).map(([what, added]) => [way, what, added] as const),
  ),
)("refuses %s with %s added to the request", async (way, _, added) => {
  await turn("everyone", "google-calendars", "calendar-adding");
  await startsNothing(await start(way, added), 400);
});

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

it("never signs in with a calendar connection", async () => {
  await startsNothing(
    await post("/sign-in/social", {
      provider: CALENDAR_PROVIDER,
      callbackURL: "/",
    }),
    404,
  );
});
