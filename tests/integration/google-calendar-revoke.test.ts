import { symmetricEncrypt } from "better-auth/crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  disconnectGoogleCalendar,
  forgetGoogleCalendar,
} from "@/server/actions/google-calendar.ts";
import {
  accounts,
  members,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import { revokeGoogleCalendar } from "@/server/google/revoke.ts";
import { processOutbox, queueSideEffect } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// The queued work that tells Google a member disconnected, and what it holds
// before and after it runs.

const SECRET = "test-secret-for-calendar-0123456789abcdef0123456789";
const GOOGLE_ACCOUNT = "alex.kim@example.com";
const env = { BETTER_AUTH_SECRET: SECRET };

let t: Awaited<ReturnType<typeof createTestDb>>;
let member: { id: string; accountId: string };
let revoked: string[];
let answers: (() => Response)[];
beforeEach(async () => {
  t = await createTestDb();
  await t.db
    .insert(accounts)
    .values({ id: "user", name: "Alex Kim", email: "alex@example.test" });
  const [row] = await t.db
    .insert(members)
    .values({ firstName: "Alex", lastName: "Kim", accountId: "user" })
    .returning();
  member = { id: row.id, accountId: "user" };
  revoked = [];
  answers = [];
});
afterEach(() => t.close());

const connect = async (id: string) =>
  t.db.insert(signInMethods).values({
    id,
    accountId: GOOGLE_ACCOUNT,
    providerId: "google-calendar",
    userId: "user",
    refreshToken: await symmetricEncrypt({ key: SECRET, data: `token-${id}` }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
const run = () =>
  processOutbox(t.db, {
    "google-calendar-revoke": revokeGoogleCalendar({
      env,
      fetch: async (_url, init) => {
        const answer = answers.shift()?.() ?? Response.json({});
        if (answer.ok) {
          revoked.push(
            new URLSearchParams(String(init?.body)).get("token") ?? "",
          );
        }
        return answer;
      },
    }),
  });
const queued = () => t.db.select().from(outbox);

it("holds the Google account's id only until the work is done", async () => {
  await connect("first");
  await disconnectGoogleCalendar(t.db, { memberId: member.id }, {});
  expect((await queued())[0].payload).toMatchObject({
    connectionId: "first",
    googleAccountId: GOOGLE_ACCOUNT,
  });
  await run();
  expect(revoked).toEqual(["token-first"]);
  const [row] = await queued();
  expect(row.doneAt).not.toBeNull();
  expect(row.payload).toEqual({ connectionId: "first" });
});

it("looks again each time it's tried, so connecting again after a failed try is seen", async () => {
  await connect("first");
  await disconnectGoogleCalendar(t.db, { memberId: member.id }, {});
  answers = [() => new Response(null, { status: 503 })];
  await run();
  expect((await queued())[0].doneAt).toBeNull();

  await connect("second");
  await run();
  expect(revoked).toEqual([]);
  const [row] = await queued();
  expect(row.doneAt).not.toBeNull();
  expect(row.payload).toEqual({ connectionId: "first" });
});

it("always revokes for a deleted account, and keeps its address in no queued work, an earlier disconnect's included", async () => {
  await connect("first");
  await disconnectGoogleCalendar(t.db, { memberId: member.id }, {});
  await connect("second");
  await t.db.transaction((tx) => forgetGoogleCalendar(tx, member));
  const rows = JSON.stringify(await queued());
  expect(rows).not.toContain(GOOGLE_ACCOUNT);
  expect(rows).not.toContain(member.id);
  await run();
  expect(revoked.sort()).toEqual(["token-first", "token-second"]);
});

it("still revokes for work queued without the Google account's id", async () => {
  await connect("second");
  const token = await symmetricEncrypt({ key: SECRET, data: "token-first" });
  await t.db.transaction((tx) =>
    queueSideEffect(tx, {
      key: "google-calendar-revoke:first",
      kind: "google-calendar-revoke",
      payload: { connectionId: "first", token },
    }),
  );
  await run();
  expect(revoked).toEqual(["token-first"]);
});
