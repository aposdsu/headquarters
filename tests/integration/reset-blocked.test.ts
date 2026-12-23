import { afterEach, beforeEach, expect, it } from "vitest";
import { accounts, members, signInMethods } from "@/server/db/schema.ts";
import { resetBlockedBy } from "@/server/forced-reset.ts";
import { createTestDb } from "../support/db.ts";

// Why an officer can't reset someone's password: there's none to reset.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.close());

async function member(providers: string[] | null) {
  let accountId: string | null = null;
  if (providers) {
    accountId = crypto.randomUUID();
    await t.db.insert(accounts).values({
      id: accountId,
      name: "Pat Rivera",
      email: "pat@example.test",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (const providerId of providers) {
      await t.db.insert(signInMethods).values({
        id: crypto.randomUUID(),
        accountId: `${providerId}-1`,
        providerId,
        userId: accountId,
        password: providerId === "credential" ? "hash" : null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
  }
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Rivera", accountId })
    .returning();
  return m.id;
}

it.each([
  ["someone with a password", ["credential"], null],
  ["someone with a password and Google", ["credential", "google"], null],
  ["someone with Google alone", ["google"], "google-only"],
  ["someone who has never signed in", null, "never-signed-in"],
  ["an account with neither yet", [], "no-password"],
] as const)("for %s", async (_who, providers, reason) => {
  const id = await member(providers && [...providers]);
  expect(await resetBlockedBy(t.db, id)).toBe(reason);
});
