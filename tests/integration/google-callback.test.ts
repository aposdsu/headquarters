import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { GET } from "@/app/api/google/callback/route.ts";
import {
  admins,
  chapterSettings,
  googleConnections,
  members,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { googleRequest } from "@/server/google/client.ts";
import { giveBackAccess } from "@/server/google/connect.ts";
import {
  getGoogleConnection,
  saveGoogleConnection,
} from "@/server/google/tokens.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// Google's way back from signing in as one of HQ's accounts, and what happens to
// the access Google just gave when the sign-in is refused.

const held = vi.hoisted(() => ({
  db: null as unknown,
  memberId: "",
  account: "sending",
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => ({ value: `nonce.${held.account}` }),
  }),
}));
vi.mock("@/server/db", () => ({ getDb: () => held.db }));
vi.mock("@/server/request", () => ({
  getRequestActor: async () => ({ memberId: held.memberId }),
  getRequestAccess: async () =>
    loadAccess(held.db as Parameters<typeof loadAccess>[0], held.memberId),
}));

const SENDING = "notifications@example.test";
const TOKEN = "1//0g-just-given";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  // Without HQ's own sign-in details no account can be used, whatever it allows.
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_ID", "internal-client-id");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_SECRET", "internal-client-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  vi.stubEnv("APP_SWITCHES", "on");
  clearSwitchCache();
  t = await createTestDb();
  const [admin] = await t.db
    .insert(members)
    .values({ firstName: "Priya", lastName: "Raman" })
    .returning();
  await t.db.insert(admins).values({ memberId: admin.id });
  await t.db.insert(chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "calendarEmail", value: "calendar@example.test" },
  ]);
  held.db = t.db;
  held.memberId = admin.id;
  held.account = "sending";
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await t.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SCOPES =
  "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly";
const OWN = "priya.raman@example.test";

const idTokenOf = (email: string) =>
  `e30.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.`;

/**
 * Google, as `email` signs in. As with the real one, revoking any token ends
 * every token that account has given.
 */
function google({
  email = SENDING,
  idToken = idTokenOf(email),
  scope = SCOPES,
  meanwhile = async () => {},
  revoke = () => Response.json({}),
}: {
  email?: string;
  idToken?: string;
  scope?: string;
  /** What happens in HQ before Google answers. */
  meanwhile?: () => Promise<unknown>;
  revoke?: () => Response;
} = {}) {
  const revoked: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (String(url) === SEND) return Response.json({ id: "sent" });
    const form = new URLSearchParams(String(init?.body));
    if (String(url).endsWith("/revoke")) {
      revoked.push(form.get("token") ?? "");
      return revoke();
    }
    if (form.get("grant_type") === "refresh_token") {
      return revoked.length > 0
        ? Response.json({ error: "invalid_grant" }, { status: 400 })
        : Response.json({ access_token: "access" });
    }
    await meanwhile();
    return Response.json({
      access_token: "access",
      refresh_token: TOKEN,
      id_token: idToken,
      scope,
    });
  });
  return revoked;
}
const comeBack = async () =>
  new URL(
    (
      await GET(
        new NextRequest(
          "https://app.example.test/api/google/callback?state=nonce&code=c",
        ),
      )
    ).headers.get("location")!,
  ).searchParams.get("result");
const setSending = (value: string) =>
  t.db
    .update(chapterSettings)
    .set({ value })
    .where(eq(chapterSettings.name, "sendingEmail"));
const changeAddress = () => setSending("announcements@example.test");
const connect = (email: string, brokenAt: Date | null = null) =>
  saveGoogleConnection(t.db, {
    account: "sending",
    email,
    refreshToken: "1//0g-in-use",
    scopes: [],
  }).then(() => t.db.update(googleConnections).set({ brokenAt }));
const sendEmail = () =>
  googleRequest({
    db: t.db,
    account: "sending",
    url: SEND,
    method: "POST",
    body: { raw: "" },
    schema: z.object({ id: z.string() }),
  });

it("leaves the access alone when a connected account's reconnection isn't saved, and its connection still works", async () => {
  await connect(SENDING);
  const revoked = google({ meanwhile: changeAddress });
  expect(await comeBack()).toBe("failed");
  expect(revoked).toEqual([]);
  await setSending(SENDING);
  expect(await sendEmail()).toEqual({ id: "sent" });
});

it("leaves the access alone when the connected sending account signs in for the calendar account, and email still sends", async () => {
  // Letter case doesn't make it another account.
  await connect("Notifications@Example.test");
  held.account = "calendar";
  const revoked = google();
  expect(await comeBack()).toBe("wrong-account");
  expect(revoked).toEqual([]);
  expect(await getGoogleConnection(t.db, "calendar")).toBeNull();
  expect(await sendEmail()).toEqual({ id: "sent" });
});

it("leaves the access alone when a connected account reconnects without every permission, and its connection still works", async () => {
  await connect(SENDING);
  const revoked = google({ scope: "openid email" });
  expect(await comeBack()).toBe("missing-permission");
  expect(revoked).toEqual([]);
  expect(await sendEmail()).toEqual({ id: "sent" });
});

it("leaves the access alone for a saved address that isn't connected yet, and for a connection Google ended", async () => {
  held.account = "calendar";
  const notYet = google();
  expect(await comeBack()).toBe("wrong-account");
  expect(notYet).toEqual([]);

  // Made as an address that's no longer one of the saved ones.
  await connect(OWN, new Date());
  const ended = google({ email: OWN });
  expect(await comeBack()).toBe("wrong-account");
  expect(ended).toEqual([]);
});

it("leaves the access alone when it can't tell who signed in, or can't look the account up", async () => {
  const revoked = google({ idToken: "not-a-token" });
  expect(await comeBack()).toBe("failed");
  expect(revoked).toEqual([]);

  const down = {
    select: () => {
      throw new Error("The database didn't answer.");
    },
  } as unknown as typeof t.db;
  await giveBackAccess(down, { email: OWN, token: TOKEN });
  expect(revoked).toEqual([]);
});

it("gives back the access of an account HQ doesn't use", async () => {
  await connect(SENDING);
  const other = google({ email: OWN });
  expect(await comeBack()).toBe("wrong-account");
  expect(other).toEqual([TOKEN]);
});

it("gives back the access when the address changed meanwhile and the old one is no longer used, and says the same when Google won't take it", async () => {
  for (const revoke of [
    () => Response.json({}),
    () => new Response(null, { status: 500 }),
    () => {
      throw new TypeError("fetch failed");
    },
  ]) {
    await setSending(SENDING);
    const revoked = google({ meanwhile: changeAddress, revoke });
    expect(await comeBack()).toBe("failed");
    expect(revoked).toEqual([TOKEN]);
    expect(await getGoogleConnection(t.db, "sending")).toBeNull();
  }
});

it("keeps the access when the address is still the same", async () => {
  const revoked = google();
  expect(await comeBack()).toBe("connected");
  expect(revoked).toEqual([]);
  expect(await getGoogleConnection(t.db, "sending")).toMatchObject({
    email: SENDING,
  });
});
