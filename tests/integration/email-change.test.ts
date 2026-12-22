import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import {
  confirmEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change.ts";
import { previewMemberUpdate } from "@/server/actions/member-update.ts";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  featureSwitches,
  members,
  outbox,
  terms,
} from "@/server/db/schema.ts";
import { CONFIRM_KIND, getPendingEmailChange } from "@/server/email-change.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let switches: string | undefined;
const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  switches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db
    .insert(featureSwitches)
    .values({ name: "force-password-reset", state: "everyone" });
});
afterEach(async () => {
  if (switches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = switches;
  unpinClock();
  clearSwitchCache();
  await t.close();
});

/** A member who signs in; an admin, who has every permission, when asked. */
async function member(name: string, admin = false) {
  const email = `${name}@example.test`;
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: "a-long-made-up-password",
    name,
  });
  const [m] = await t.db
    .insert(members)
    .values({ firstName: name, lastName: "Lee", email, accountId })
    .returning();
  if (admin) await t.db.insert(admins).values({ memberId: m.id });
  return m;
}

it("an officer can't change their own sign-in email without their password", async () => {
  const officer = await member("officer", true);
  const own = await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: officer.id, email: "elsewhere@example.test" },
  );
  expect(own).toMatchObject({ ok: false, error: "forbidden" });
  expect(await getPendingEmailChange(t.db, officer.id)).toBeNull();
});

it("sending the link again gives it a fresh 7 days", async () => {
  const officer = await member("officer", true);
  const pat = await member("pat");
  const asked = await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: pat.id, email: "pat.new@example.test" },
  );
  expect(asked.ok).toBe(true);

  pinClock(new Date(Date.parse("2027-02-10T20:00:00Z") + 6 * DAY));
  const again = await resendEmailChange(
    t.db,
    { memberId: pat.id },
    { memberId: pat.id },
  );
  expect(again.ok).toBe(true);
  const pending = await getPendingEmailChange(t.db, pat.id);
  expect(pending!.expiresAt.getTime() - pending!.sentAt.getTime()).toBe(
    7 * DAY,
  );

  // Past the first link's 7 days, the new one still works.
  pinClock(new Date(Date.parse("2027-02-10T20:00:00Z") + 8 * DAY));
  expect(await getPendingEmailChange(t.db, pat.id)).not.toBeNull();
});

it("no officer changes the sign-in email of someone who can change permissions, one by one or from the member list", async () => {
  const officer = await member("officer", true);
  const other = await member("riley", true);
  const email = "elsewhere@example.test";
  expect(
    await changeMemberEmail(
      t.db,
      { memberId: officer.id },
      { memberId: other.id, email },
    ),
  ).toMatchObject({ ok: false, error: "forbidden" });

  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  clearSwitchCache();
  const preview = await previewMemberUpdate(
    t.db,
    { memberId: officer.id },
    { columns: ["HQ ID", "Email"], rows: [[other.id, email]] },
  );
  expect(preview).toMatchObject({
    ok: true,
    data: {
      members: [],
      skipped: [
        {
          label: "Can't change",
          reason: expect.stringContaining("can change permissions"),
        },
      ],
    },
  });
  expect(await getPendingEmailChange(t.db, other.id)).toBeNull();
});

it("a change an officer asked for stops working once the member can change permissions", async () => {
  const officer = await member("officer", true);
  const pat = await member("pat");
  await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: pat.id, email: "pat.new@example.test" },
  );
  await t.db.insert(admins).values({ memberId: pat.id });
  const [row] = await t.db
    .select()
    .from(outbox)
    .where(eq(outbox.kind, CONFIRM_KIND));
  const { url } = row!.payload as { url: string };
  expect(
    await confirmEmailChange(t.db, url.slice(url.lastIndexOf("/") + 1)),
  ).toEqual({ ok: false, error: "expired" });
});

it("takes the address they sign in with when their record has another, with no link", async () => {
  const officer = await member("officer", true);
  const pat = await member("pat");
  const typed = () =>
    t.db
      .update(members)
      .set({ email: "typed@example.test", emailBouncedAt: new Date() })
      .where(eq(members.id, pat.id));
  const record = async () =>
    (await t.db.select().from(members).where(eq(members.id, pat.id)))[0]!;
  const change = { memberId: pat.id, email: "PAT@example.test" };

  await typed();
  expect(
    await changeMemberEmail(t.db, { memberId: officer.id }, change),
  ).toMatchObject({ ok: true, data: { waiting: false } });
  expect(await record()).toMatchObject({
    email: "pat@example.test",
    emailBouncedAt: null,
  });
  expect(await t.db.select().from(outbox)).toHaveLength(0);
  // Matching already, there's nothing to change.
  expect(
    await changeMemberEmail(t.db, { memberId: officer.id }, change),
  ).toMatchObject({ error: "invalid-input" });

  // The member can do the same, with their password.
  await typed();
  const own = { email: "pat@example.test", password: "not-the-password" };
  expect(
    await requestEmailChange(t.db, { memberId: pat.id }, own),
  ).toMatchObject({ fieldErrors: { password: [expect.any(String)] } });
  expect(
    await requestEmailChange(
      t.db,
      { memberId: pat.id },
      { ...own, password: "a-long-made-up-password" },
    ),
  ).toMatchObject({ ok: true, data: { waiting: false } });
  expect((await record()).email).toBe("pat@example.test");
});
