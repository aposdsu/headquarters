import { afterAll, beforeAll, expect, it } from "vitest";
import { createAuth } from "@/server/auth.ts";
import { SEED_PASSWORD, seed, seedAccounts } from "@/server/db/seed.ts";
import { getSignedInAccount } from "@/server/session.ts";
import { sessionCookies } from "../support/auth.ts";
import { createTestDb } from "../support/db.ts";

// The e2e sign-in helper's cookies, checked against PGlite: the e2e spec
// itself needs CI's Postgres.
let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  t = await createTestDb();
  await seed(t.db);
});
afterAll(() => t.close());

it("signs in as a seeded account with the cookies the helper makes", async () => {
  const [account] = seedAccounts;
  const cookies = await sessionCookies(t.db, account.email);
  const headers = new Headers({
    cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
  });
  expect(await getSignedInAccount(headers, createAuth(t.db))).toEqual({
    id: account.id,
    email: account.email,
    name: account.name,
  });
});

it("refuses an email no seeded account has", async () => {
  await expect(sessionCookies(t.db, "nobody@example.test")).rejects.toThrow(
    "No seeded account",
  );
});

it("signs a seeded account in with the seed password", async () => {
  const res = await createAuth(t.db).handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": "203.0.113.200",
      },
      body: JSON.stringify({
        email: seedAccounts[1].email,
        password: SEED_PASSWORD,
      }),
    }),
  );
  expect(res.status).toBe(200);
});
