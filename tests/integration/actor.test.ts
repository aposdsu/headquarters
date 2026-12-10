import { afterEach, beforeEach, expect, it } from "vitest";
import { getActor } from "@/server/actions/actor.ts";
import { seed, seedAccounts, seedMembers } from "@/server/db/seed.ts";
import { createTestDb } from "../support/db.ts";

// getActor turns the signed-in account into the member actions run for.
let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seed(t.db);
});
afterEach(() => t.close());

const headers = new Headers();
const signedInAs = (id: string | null) => async () => (id ? { id } : null);

it("finds the member whose account is signed in", async () => {
  expect(await getActor(headers, t.db, signedInAs(seedAccounts[1].id))).toEqual(
    { memberId: seedMembers[1].id },
  );
});

it("gives null when nobody is signed in", async () => {
  expect(await getActor(headers, t.db, signedInAs(null))).toBeNull();
});

it("gives null for an account that belongs to no member", async () => {
  expect(
    await getActor(headers, t.db, signedInAs("an-account-with-no-member")),
  ).toBeNull();
});
