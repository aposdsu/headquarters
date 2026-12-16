import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import { accounts, members } from "@/server/db/schema.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Members' two-step sign-in through Better Auth's endpoints, as the browser
// calls them.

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

let ip = 0;
const post = (path: string, body: unknown, cookie = "") =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": `198.51.100.${++ip}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );

const cookiesFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");

it("keeps emailed codes for a member who set up with only those, after the kinds change", async () => {
  const email = "emailed@example.test";
  const password = "a-member-password";
  const { id } = await createAccount(t.db, {
    email,
    password,
    name: "Ana Ruiz",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Ana", lastName: "Ruiz", accountId: id });
  // Set up with emailed codes only: on, with no authenticator app.
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, id));

  // The system admin now allows only authenticator apps.
  await saveTwoStepSettings(t.db, {
    everyone: "required",
    admins: "required",
    app: true,
    email: false,
  });
  const signIn = await post("/sign-in/email", { email, password });
  expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true });
  const waiting = cookiesFrom(signIn);
  expect((await post("/two-factor/send-otp", {}, waiting)).status).toBe(200);

  // A member with nothing set up gets no emailed codes while they aren't allowed.
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: false })
    .where(eq(accounts.id, id));
  const session = cookiesFrom(
    await post("/sign-in/email", { email, password }),
  );
  expect((await post("/two-factor/send-otp", {}, session)).status).toBe(404);
});
