import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { invitations, members, sessions } from "@/server/db/schema.ts";
import { invitationExpiry, newInvitationToken } from "@/server/invitations.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Where "Create account" on an invitation goes next.

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => state.db }));

process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
const { accept } = await import("@/app/invite/[token]/actions.ts");

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
  state.db = t.db;
});
afterAll(() => t.close());

let n = 0;
async function invite() {
  const email = `new-${++n}@example.test`;
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Lee", email })
    .returning();
  const { token, tokenHash } = newInvitationToken();
  const sentAt = new Date();
  await t.db.insert(invitations).values({
    memberId: member!.id,
    tokenHash,
    sentAt,
    expiresAt: invitationExpiry(sentAt),
  });
  return { token, memberId: member!.id };
}

const setRule = (level: "off" | "required") =>
  saveTwoStepSettings(t.db, {
    everyone: level,
    admins: level,
    app: true,
    email: false,
  });

it("goes to onboarding, or first to two-step setup when it's required", async () => {
  await setRule("off");
  const password = "long-enough-password";
  const first = await invite();
  expect(await accept({ token: first.token, password })).toEqual({
    ok: true,
    next: "/welcome",
  });

  await setRule("required");
  const second = await invite();
  expect(await accept({ token: second.token, password })).toEqual({
    ok: true,
    next: "/two-step/setup",
  });
  // Signed in, so setup opens without the password being typed again.
  const [member] = await t.db
    .select()
    .from(members)
    .where(eq(members.id, second.memberId));
  expect(
    await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, member!.accountId!)),
  ).toHaveLength(1);
});
