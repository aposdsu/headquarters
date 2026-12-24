import { afterEach, beforeEach, expect, it } from "vitest";
import { accounts, members, signInMethods } from "@/server/db/schema.ts";
import { resetOffer } from "@/server/forced-reset.ts";
import { createTestDb } from "../support/db.ts";

// What an officer's reset would do for a member, and why there's sometimes
// nothing to reset.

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
  ["someone with a password", ["credential"], null, null],
  ["someone with a password and Google", ["credential", "google"], null, "too"],
  ["someone with Google alone", ["google"], null, "only"],
  ["someone who has never signed in", null, "never-signed-in", null],
  ["an account with neither yet", [], "nothing-set", null],
] as const)("for %s", async (_who, providers, blocked, google) => {
  const id = await member(providers && [...providers]);
  expect(await resetOffer(t.db, id)).toEqual({ blocked, google });
});

it("for an account with neither whose reset still waits", async () => {
  const id = await member([]);
  await t.db.update(accounts).set({ passwordResetForcedAt: new Date() });
  expect(await resetOffer(t.db, id)).toEqual({
    blocked: null,
    google: "only",
  });
});
