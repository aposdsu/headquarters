import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { getActor } from "@/server/actions/actor.ts";
import { createAuth } from "@/server/auth.ts";
import { members, sessions } from "@/server/db/schema.ts";
import { getLiveSession, getSignedInTwoStep } from "@/server/session.ts";
import { createTestDb } from "../support/db.ts";

const BASE = "http://localhost:3000";
let t: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = BASE;
  t = await createTestDb();
});
afterAll(() => t.close());

it("refuses a device signed out moments ago, while its cached cookie still passes the usual check", async () => {
  const auth = createAuth(t.db);
  const email = "ana@example.test";
  const password = "a-member-password";
  const account = await createAccount(t.db, { email, password, name: "Ana" });
  await t.db
    .insert(members)
    .values({ firstName: "Ana", lastName: "Reyes", accountId: account.id });
  const signedIn = await auth.handler(
    new Request(`${BASE}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ email, password }),
    }),
  );
  const headers = new Headers({
    cookie: signedIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  });
  const usual = () =>
    getActor(headers, t.db, (h) => getSignedInTwoStep(h, auth));
  const live = () => getActor(headers, t.db, (h) => getLiveSession(h, auth));
  expect(await live()).not.toBeNull();

  await t.db.delete(sessions);
  expect(await usual()).not.toBeNull();
  expect(await live()).toBeNull();
});
