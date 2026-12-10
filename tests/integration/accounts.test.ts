import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  t = await createTestDb();
});
afterAll(() => t.close());

it("refuses a password shorter than 8 or longer than 128 characters", async () => {
  const input = { email: "a@example.test", name: "A" };
  await expect(
    createAccount(t.db, { ...input, password: "short" }),
  ).rejects.toThrow("8 to 128");
  await expect(
    createAccount(t.db, { ...input, password: "x".repeat(129) }),
  ).rejects.toThrow("8 to 128");
});

it("refuses something that isn't an email address", async () => {
  await expect(
    createAccount(t.db, {
      email: "not-an-email",
      name: "A",
      password: "long-enough-password",
    }),
  ).rejects.toThrow("isn't an email");
});

it("refuses a second account for the same email in another letter case", async () => {
  const password = "long-enough-password";
  await createAccount(t.db, {
    email: "case@example.test",
    name: "A",
    password,
  });
  await expect(
    createAccount(t.db, { email: "CASE@example.test", name: "B", password }),
  ).rejects.toThrow();
});

it("turns off Better Auth's own profile and email edits", async () => {
  const auth = createAuth(t.db);
  for (const path of ["update-user", "change-email"]) {
    const res = await auth.handler(
      new Request(`http://localhost:3000/api/auth/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ name: "Someone else" }),
      }),
    );
    expect(res.status).toBe(404);
  }
});
