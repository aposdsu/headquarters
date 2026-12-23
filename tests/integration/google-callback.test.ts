import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/google/callback/route.ts";
import { admins, chapterSettings, members } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { getGoogleConnection } from "@/server/google/tokens.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// Google's way back, when the account's address changes between HQ checking who
// signed in and saving the connection.

const held = vi.hoisted(() => ({ db: null as unknown, memberId: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "nonce.sending" }) }),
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
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  vi.stubEnv("APP_SWITCHES", "on");
  clearSwitchCache();
  t = await createTestDb();
  const [admin] = await t.db
    .insert(members)
    .values({ firstName: "Priya", lastName: "Raman" })
    .returning();
  await t.db.insert(admins).values({ memberId: admin.id });
  await t.db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: SENDING });
  held.db = t.db;
  held.memberId = admin.id;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await t.close();
});

/** Google, whose answer about who signed in comes after `meanwhile`. */
function google(meanwhile: () => Promise<unknown>, revoke: () => Response) {
  const revoked: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (String(url).endsWith("/revoke")) {
      revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? "");
      return revoke();
    }
    await meanwhile();
    const claims = Buffer.from(JSON.stringify({ email: SENDING }));
    return Response.json({
      access_token: "access",
      refresh_token: TOKEN,
      id_token: `e30.${claims.toString("base64url")}.`,
      scope:
        "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly",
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
const changeAddress = () =>
  t.db
    .update(chapterSettings)
    .set({ value: "announcements@example.test" })
    .where(eq(chapterSettings.name, "sendingEmail"));

it("gives Google back the access it just gave when the address changed meanwhile, and says the same when Google won't take it", async () => {
  for (const answer of [
    () => Response.json({}),
    () => new Response(null, { status: 500 }),
    () => {
      throw new TypeError("fetch failed");
    },
  ]) {
    await t.db.update(chapterSettings).set({ value: SENDING });
    const revoked = google(changeAddress, answer);
    expect(await comeBack()).toBe("failed");
    expect(revoked).toEqual([TOKEN]);
    expect(await getGoogleConnection(t.db, "sending")).toBeNull();
  }
});

it("keeps the access when the address is still the same", async () => {
  const revoked = google(
    async () => {},
    () => Response.json({}),
  );
  expect(await comeBack()).toBe("connected");
  expect(revoked).toEqual([]);
  expect(await getGoogleConnection(t.db, "sending")).toMatchObject({
    email: SENDING,
  });
});
