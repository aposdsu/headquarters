// The gray line for someone who stops being a group admin names only them, so
// nothing on screen shows whether who did it was kept. What HQ sends has it.
// Vitest + PGlite.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setAdmin } from "@/server/actions/message-groups.ts";
import { chatMembers, chats, members, outbox } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { chatPayload, MESSAGES_CHAT } from "@/server/messages/queue.ts";
import { createTestDb } from "../support/db.ts";

// HQ also tries to send each change at once, after it has answered.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", "https://messages.invalid");
  vi.stubEnv("MESSAGES_SECRET", "a-made-up-secret-for-tests-only-0123456789");
  // Nothing leaves the test: the job stays in the outbox to be read.
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no service here")));
  clearSwitchCache();
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await t.close();
});

it("keeps who did it when someone is stopped from being a group admin", async () => {
  const { db } = t;
  const [ana, ben] = (
    await db
      .insert(members)
      .values(
        ["Ana", "Ben"].map((firstName) => ({ firstName, lastName: "Rivera" })),
      )
      .returning({ id: members.id })
  ).map((m) => m.id) as [string, string];
  const [chat] = await db
    .insert(chats)
    .values({ kind: "group", peopleKey: "ana,ben" })
    .returning({ id: chats.id });
  const chatId = chat!.id;
  const at = new Date();
  await db.insert(chatMembers).values(
    [ana, ben].map((memberId) => ({
      chatId,
      memberId,
      joinedAt: at,
      seesFrom: at,
      isAdmin: true,
    })),
  );

  const stopped = await setAdmin(
    db,
    { memberId: ana },
    { chatId, memberId: ben, isAdmin: false },
  );
  while (background.length > 0) await background.shift()!.catch(() => {});
  expect(stopped.ok, JSON.stringify(stopped)).toBe(true);

  const jobs = await db
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, MESSAGES_CHAT));
  const lines = jobs.flatMap((job) => chatPayload.parse(job.payload).lines);
  expect(lines).toMatchObject([
    { what: "stopped-admin", byMemberId: ana, memberIds: [ben] },
  ]);
});
