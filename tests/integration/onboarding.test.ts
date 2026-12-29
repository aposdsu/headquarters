import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  acceptInvitation,
  saveAboutYou,
  saveContact,
  saveDetails,
} from "@/server/actions/onboarding.ts";
import {
  accounts,
  featureSwitches,
  invitations,
  members,
} from "@/server/db/schema.ts";
import { createAuth } from "@/server/auth.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  invitationExpiry,
  newInvitationToken,
  readInvitationLink,
} from "@/server/invitations.ts";
import { loadOnboarding } from "@/server/onboarding.ts";
import { createTestDb } from "../support/db.ts";

// The rules behind accepting an invitation and onboarding, as far as the
// screens can't show them: who may save what, and in which order.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  t = await createTestDb();
});
afterAll(() => t.close());

const password = "long-enough-password";

async function invite(sentAt = new Date()) {
  const [member] = await t.db
    .insert(members)
    .values({
      firstName: "Pat",
      lastName: "Lee",
      email: `${randomUUID()}@example.test`,
    })
    .returning();
  const { token, tokenHash } = newInvitationToken();
  await t.db.insert(invitations).values({
    memberId: member!.id,
    tokenHash,
    sentAt,
    expiresAt: invitationExpiry(sentAt),
  });
  return { member: member!, token, actor: { memberId: member!.id } };
}

const saved = (memberId: string) =>
  t.db
    .select()
    .from(members)
    .where(eq(members.id, memberId))
    .then((r) => r[0]!);

const about = {
  firstName: "Patricia",
  middleName: "",
  lastName: "Lee",
  preferredFirstName: "",
  pronouns: "",
};

it("accepts a link once, for the member it was made for", async () => {
  const mine = await invite();
  const other = await invite();
  const input = { token: mine.token, password };

  expect(await acceptInvitation(t.db, other.actor, input)).toMatchObject({
    error: "not-found",
  });
  expect(await acceptInvitation(t.db, mine.actor, input)).toMatchObject({
    ok: true,
  });
  expect(await acceptInvitation(t.db, mine.actor, input)).toMatchObject({
    error: "not-found",
  });

  const member = await saved(mine.member.id);
  expect(member.onboardingStep).toBe(1);
  const [account] = await t.db
    .select()
    .from(accounts)
    .where(eq(accounts.id, member.accountId!));
  expect(account!.email).toBe(mine.member.email!.toLowerCase());
  expect(await readInvitationLink(t.db, mine.token)).toEqual({
    state: "used",
  });
});

it("makes nothing from an expired link or while invitations are off", async () => {
  const old = await invite(new Date(Date.now() - 8 * 24 * 60 * 60 * 1000));
  expect(await readInvitationLink(t.db, old.token)).toEqual({
    state: "expired",
  });
  expect(
    await acceptInvitation(t.db, old.actor, { token: old.token, password }),
  ).toMatchObject({ error: "not-found" });

  const fresh = await invite();
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "off" });
  clearSwitchCache();
  expect(
    await acceptInvitation(t.db, fresh.actor, {
      token: fresh.token,
      password,
    }),
  ).toMatchObject({ error: "not-found" });
  await t.db.delete(featureSwitches);
  clearSwitchCache();
  expect((await saved(fresh.member.id)).accountId).toBeNull();
});

it("saves the steps in order and then stops", async () => {
  const { actor, member, token } = await invite();
  await acceptInvitation(t.db, actor, { token, password });
  const contact = { phone: "+1 (619) 555-0134" };

  // No skipping ahead.
  expect(await saveContact(t.db, actor, contact)).toMatchObject({
    error: "not-found",
  });
  await saveAboutYou(t.db, actor, about);
  expect((await saved(member.id)).onboardingStep).toBe(2);
  // Going back to step 1 doesn't lose the place reached.
  await saveAboutYou(t.db, actor, about);
  expect((await saved(member.id)).onboardingStep).toBe(2);

  expect(
    await saveContact(t.db, actor, { ...contact, phone: " " }),
  ).toMatchObject({ error: "invalid-input" });
  // With no field the chapter requires, contact is the last step.
  expect(await saveContact(t.db, actor, contact)).toMatchObject({
    data: { next: null },
  });
  expect((await saved(member.id)).onboardingStep).toBeNull();
  expect(await saveAboutYou(t.db, actor, about)).toMatchObject({
    error: "not-found",
  });
  expect(await saveDetails(t.db, actor, { answers: {} })).toMatchObject({
    error: "not-found",
  });
});

it("keeps the address the member signs in with, whatever email the contact step is sent", async () => {
  const { actor, member, token } = await invite();
  await acceptInvitation(t.db, actor, { token, password });
  await saveAboutYou(t.db, actor, about);
  expect(
    await saveContact(t.db, actor, {
      phone: "+1 (619) 555-0134",
      email: `typed-${member.email}`,
    }),
  ).toMatchObject({ ok: true });

  // The address on their record, which officers and HQ's emails use, is still
  // the one that signs them in.
  const now = await saved(member.id);
  expect(now.phone).toBe("+1 (619) 555-0134");
  expect(now.email).toBe(member.email);
  const signIn = await createAuth(t.db).handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ email: now.email, password }),
    }),
  );
  expect(signIn.status).toBe(200);
});

it("shows the sign-in address on the contact step", async () => {
  const { actor, member, token } = await invite();
  await acceptInvitation(t.db, actor, { token, password });
  // Someone who changed it here while that was still possible.
  await t.db
    .update(members)
    .set({ email: `typed-${member.email}` })
    .where(eq(members.id, member.id));
  expect((await loadOnboarding(t.db, member.id))?.member.email).toBe(
    member.email,
  );
});
