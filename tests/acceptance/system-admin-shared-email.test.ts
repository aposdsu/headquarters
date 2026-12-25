import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import {
  members,
  outbox,
  systemAdminSignInMethods,
  systemAdmins,
} from "@/server/db/schema.ts";
import { RESET_EMAIL_KIND } from "@/server/email/password-reset.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createSystemAuth } from "@/server/system-auth.ts";
import { createTestDb } from "../support/db.ts";

// A member and a system admin with one email keep separate passwords: changing
// or resetting the member's leaves the system admin able to sign in with theirs.
// The other direction is in system-admin-login.spec.ts.

const BASE = "http://localhost:3000";
const EMAIL = "both@example.test";
const MEMBER_FIRST = "the-members-first-long-password";
const MEMBER_CHANGED = "the-members-changed-long-password";
const MEMBER_RESET = "the-members-reset-long-password";
const ADMIN_PASSWORD = "the-system-admins-own-long-password";

let t: Awaited<ReturnType<typeof createTestDb>>;
let ip = 0;
beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  clearSwitchCache();
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  clearSwitchCache();
  await t.close();
});

it("Confirm changing or resetting a member's password leaves a system admin with the same email able to sign in with their own password", async () => {
  const auth = createAuth(t.db);
  const systemAuth = createSystemAuth(t.db);
  const post = (path: string, body: unknown, cookie = "") =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE,
          "x-forwarded-for": `203.0.113.${++ip % 250}`,
          cookie,
        },
        body: JSON.stringify(body),
      }),
    );

  const { id: accountId } = await createAccount(t.db, {
    email: EMAIL,
    password: MEMBER_FIRST,
    name: "Pat Member",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Member", email: EMAIL, accountId });
  const now = new Date();
  await t.db.insert(systemAdmins).values({
    id: "sa-both",
    name: EMAIL,
    email: EMAIL,
    emailVerified: true,
    twoFactorEnabled: false,
    createdAt: now,
    updatedAt: now,
  });
  await t.db.insert(systemAdminSignInMethods).values({
    id: "m-both",
    accountId: "sa-both",
    providerId: "credential",
    userId: "sa-both",
    password: await hashPassword(ADMIN_PASSWORD),
    createdAt: now,
    updatedAt: now,
  });

  const adminSignsIn = async (password: string) =>
    systemAuth.api
      .signInEmail({
        body: { email: EMAIL, password },
        headers: new Headers({ "x-forwarded-for": `198.51.100.${++ip % 250}` }),
      })
      .then(
        () => true,
        () => false,
      );
  const memberSignsIn = async (password: string) =>
    (await post("/sign-in/email", { email: EMAIL, password })).status === 200;
  const adminHash = async () =>
    (
      await t.db
        .select()
        .from(systemAdminSignInMethods)
        .where(eq(systemAdminSignInMethods.userId, "sa-both"))
    )[0]!.password;

  expect(await adminSignsIn(ADMIN_PASSWORD)).toBe(true);
  const hashBefore = await adminHash();

  // The member changes their password in Settings.
  const signedIn = await post("/sign-in/email", {
    email: EMAIL,
    password: MEMBER_FIRST,
  });
  expect(signedIn.status).toBe(200);
  const cookie = signedIn.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const changed = await post(
    "/change-password",
    {
      currentPassword: MEMBER_FIRST,
      newPassword: MEMBER_CHANGED,
      revokeOtherSessions: true,
    },
    cookie,
  );
  expect(changed.status).toBe(200);
  expect(await memberSignsIn(MEMBER_CHANGED)).toBe(true);
  expect(await adminSignsIn(ADMIN_PASSWORD)).toBe(true);
  expect(await adminSignsIn(MEMBER_CHANGED)).toBe(false);

  // The member resets it with an emailed link.
  const asked = await post("/request-password-reset", {
    email: EMAIL,
    redirectTo: "/reset-password",
  });
  expect(asked.status).toBe(200);
  const [mail] = (
    await t.db.select().from(outbox).where(eq(outbox.kind, RESET_EMAIL_KIND))
  ).slice(-1);
  const token = new URL(
    String((mail!.payload as Record<string, unknown>).url),
  ).pathname
    .split("/")
    .pop();
  const reset = await post("/reset-password", {
    token,
    newPassword: MEMBER_RESET,
  });
  expect(reset.status).toBe(200);
  expect(await memberSignsIn(MEMBER_RESET)).toBe(true);
  expect(await adminSignsIn(ADMIN_PASSWORD)).toBe(true);
  expect(await adminSignsIn(MEMBER_RESET)).toBe(false);
  expect(await adminHash()).toBe(hashBefore);
});
