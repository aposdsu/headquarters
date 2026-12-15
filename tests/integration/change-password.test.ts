import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { getAccountSettings } from "@/server/account-settings.ts";
import { createAuth } from "@/server/auth.ts";
import { members, sessions } from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

// Settings › Account › Change password, through Better Auth's own
// endpoint as the browser calls it.

const BASE = "http://localhost:3000";
let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = BASE;
  t = await createTestDb();
  auth = createAuth(t.db);
});
afterAll(() => t.close());

function post(path: string, body: unknown, cookie = "") {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": "203.0.113.9",
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** The session cookie a response set, ready to send back. */
const cookieFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => c.includes("session_token"))
    .join("; ");

it("checks the current password, keeps this session and ends the others", async () => {
  const email = "change@example.test";
  const { id } = await createAccount(t.db, {
    email,
    password: "the-first-password",
    name: "Sam Lee",
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Lee", email, accountId: id })
    .returning({ id: members.id });
  expect(await getAccountSettings(t.db, member.id)).toEqual({
    email,
    passwordChangedAt: null,
    hasPassword: true,
  });

  const here = cookieFrom(
    await post("/sign-in/email", { email, password: "the-first-password" }),
  );
  await post("/sign-in/email", { email, password: "the-first-password" });
  expect(
    await t.db.select().from(sessions).where(eq(sessions.userId, id)),
  ).toHaveLength(2);

  const wrong = await post(
    "/change-password",
    {
      currentPassword: "not-my-password",
      newPassword: "the-second-password",
      revokeOtherSessions: true,
    },
    here,
  );
  expect(wrong.status).toBe(400);
  expect((await wrong.json()).code).toBe("INVALID_PASSWORD");

  await new Promise((r) => setTimeout(r, 1100));
  const changed = await post(
    "/change-password",
    {
      currentPassword: "the-first-password",
      newPassword: "the-second-password",
      revokeOtherSessions: true,
    },
    here,
  );
  expect(changed.status).toBe(200);
  const left = await t.db
    .select({ token: sessions.token })
    .from(sessions)
    .where(eq(sessions.userId, id));
  expect(left).toHaveLength(1);
  // This browser holds the one session left.
  expect(cookieFrom(changed)).toContain(left[0].token);

  const settings = await getAccountSettings(t.db, member.id);
  expect(settings?.passwordChangedAt).toBeInstanceOf(Date);
});
