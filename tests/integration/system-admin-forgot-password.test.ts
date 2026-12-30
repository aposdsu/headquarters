import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { outbox, systemAdmins } from "@/server/db/schema.ts";
import { createSystemAuth } from "@/server/system-auth.ts";
import { resetSystemAdmin } from "@/server/system-admins.ts";
import { createTestDb } from "../support/db.ts";

// Forgot password for a system admin, and what resetting their sign-in clears.

const BASE = "http://localhost:3000";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  t = await createTestDb();
  const at = new Date();
  for (const [id, setUp] of [
    ["ready", true],
    ["new", false],
    ["boss", true],
  ] as const) {
    await t.db.insert(systemAdmins).values({
      id,
      name: `${id}@example.test`,
      email: `${id}@example.test`,
      firstName: id,
      lastName: "Ellis",
      emailVerified: true,
      twoFactorEnabled: setUp,
      createdAt: at,
      updatedAt: at,
    });
  }
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

const forgot = (email: string) =>
  createSystemAuth(t.db).api.requestPasswordReset({
    body: { email, redirectTo: `${BASE}/system/reset-password` },
    headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
  });

const queued = async () =>
  (await t.db.select().from(outbox)).map((row) => ({
    kind: row.kind,
    payload: row.payload as Record<string, unknown>,
  }));

it("queues no password email for a system admin who is not set up", async () => {
  await forgot("new@example.test");
  expect(await queued()).toEqual([]);
});

it("queues the set-a-new-password email for a system admin who is set up", async () => {
  await forgot("ready@example.test");
  const sent = await queued();
  expect(sent).toHaveLength(1);
  expect(sent[0]?.kind).toBe("system-admin-link-email");
  expect(sent[0]?.payload).toMatchObject({
    to: "ready@example.test",
    what: "password",
  });
  expect(String(sent[0]?.payload.url)).toContain(
    "/system/reset-password?token=",
  );
});

it("resetting a system admin's sign-in cancels a waiting email change", async () => {
  await t.db
    .update(systemAdmins)
    .set({
      pendingEmail: "other@example.test",
      pendingEmailHash: "a-hash",
      pendingEmailExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    })
    .where(eq(systemAdmins.id, "ready"));

  const result = await resetSystemAdmin(t.db, "boss", { id: "ready" });
  expect(result.ok).toBe(true);

  const [row] = await t.db
    .select()
    .from(systemAdmins)
    .where(eq(systemAdmins.id, "ready"));
  expect(row?.twoFactorEnabled).toBe(false);
  expect(row?.pendingEmail).toBeNull();
  expect(row?.pendingEmailHash).toBeNull();
  expect(row?.pendingEmailExpiresAt).toBeNull();
});
