import { afterEach, beforeEach, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { resendEmailChange } from "@/server/actions/email-change.ts";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, featureSwitches, members } from "@/server/db/schema.ts";
import { getPendingEmailChange } from "@/server/email-change.ts";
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
