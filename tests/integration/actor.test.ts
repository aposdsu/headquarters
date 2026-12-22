import { afterEach, beforeEach, expect, it } from "vitest";
import { getActor } from "@/server/actions/actor.ts";
import { eq } from "drizzle-orm";
import { members, sessions } from "@/server/db/schema.ts";
import { seed, seedAccounts, seedMembers } from "@/server/db/seed.ts";
import { createTestDb } from "../support/db.ts";

// getActor turns the signed-in account into the member actions run for.
let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seed(t.db);
  await startSession(seedAccounts[1].id);
});
afterEach(() => t.close());

const headers = new Headers();
const signedInAs = (id: string | null) => async () =>
  id ? { id, sessionId: `session-${id}` } : null;
const startSession = (id: string) =>
  t.db.insert(sessions).values({
    id: `session-${id}`,
    userId: id,
    token: `token-${id}`,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  });

it("finds the member whose account is signed in", async () => {
  expect(await getActor(headers, t.db, signedInAs(seedAccounts[1].id))).toEqual(
    { memberId: seedMembers[1].id },
  );
});

it("gives null once the session is ended, even with its cookie still cached", async () => {
  await t.db.delete(sessions);
  expect(
    await getActor(headers, t.db, signedInAs(seedAccounts[1].id)),
  ).toBeNull();
});

it("gives null when nobody is signed in", async () => {
  expect(await getActor(headers, t.db, signedInAs(null))).toBeNull();
});

it("gives null for an account that belongs to no member", async () => {
  expect(
    await getActor(headers, t.db, signedInAs("an-account-with-no-member")),
  ).toBeNull();
});

it("gives null for a member removed from the chapter, even with a session cookie still cached", async () => {
  await t.db
    .update(members)
    .set({ removedAt: new Date() })
    .where(eq(members.id, seedMembers[1].id));
  expect(
    await getActor(headers, t.db, signedInAs(seedAccounts[1].id)),
  ).toBeNull();
});
