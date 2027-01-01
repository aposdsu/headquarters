import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import {
  resetAdminTwoStepAsSystemAdmin,
  resetTwoStep,
} from "@/server/actions/two-step.ts";
import {
  confirmEmailChange,
  requestEmailChange,
} from "@/server/actions/email-change.ts";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  featureSwitches,
  grants,
  members,
  outbox,
  pushSubscriptions,
  rolePermissions,
  roles,
  sessions,
  terms,
  twoFactors,
  verifications,
} from "@/server/db/schema.ts";
import {
  sendTwoStepResetEmail,
  TWO_STEP_RESET_KIND,
} from "@/server/email/two-step-reset.ts";
import { CONFIRM_KIND, getPendingEmailChange } from "@/server/email-change.ts";
import type { Email } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { totpCode } from "@/server/totp.ts";
import { saveTwoStepSettings, twoStepResetOffer } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Resetting two-step sign-in for someone who lost their phone and backup
// codes: who may do it for whom, everything it takes away, and what it leaves
// someone who knows only the password. Sign-ins go through Better Auth's own
// endpoints, as the browser's do.

const BASE = "http://localhost:3000";
const PASSWORD = "a-member-password";
const NOW = new Date("2027-02-10T20:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let termId: string;
let saved: string | undefined;
beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = BASE;
  clearSwitchCache();
  t = await createTestDb();
  auth = createAuth(t.db);
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term!.id;
  await setRule("required");
});
afterEach(async () => {
  unpinClock();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

const setRule = (level: "off" | "optional" | "required") =>
  saveTwoStepSettings(t.db, {
    everyone: level,
    admins: level,
    app: true,
    email: true,
  });

let n = 0;
async function member(firstName = "Jordan") {
  const email = `member-${++n}@example.test`;
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: PASSWORD,
    name: `${firstName} Lee`,
  });
  const [row] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee", email, accountId })
    .returning();
  return { id: row!.id, accountId, email, actor: { memberId: row!.id } };
}

/** Permissions count only in the term that includes today. */
async function officer(permission = "force-a-password-reset") {
  pinClock(NOW);
  const made = await member("Alex");
  const [role] = await t.db
    .insert(roles)
    .values({ name: `Role ${n}` })
    .returning();
  await t.db.insert(rolePermissions).values({ roleId: role!.id, permission });
  await t.db
    .insert(grants)
    .values({ roleId: role!.id, termId, memberId: made.id });
  return made;
}

let ip = 0;
const post = (path: string, body: unknown, cookie = "") =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": `198.51.100.${++ip}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
const signIn = (email: string) =>
  post("/sign-in/email", { email, password: PASSWORD });
const cookiesFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");

/** Sets up an authenticator app straight after signing in, as the page does. */
const setUp = async (who: { email: string }) =>
  (await setUpApp(who)).backupCodes;

async function setUpApp(who: { email: string }) {
  const cookie = cookiesFrom(await signIn(who.email));
  const made = (await (await post("/two-step/setup", {}, cookie)).json()) as {
    totpURI: string;
    backupCodes: string[];
  };
  const secret = new URL(made.totpURI).searchParams.get("secret")!;
  const code = () => totpCode(base32(secret), Date.now());
  const done = await post("/two-factor/verify-totp", { code: code() }, cookie);
  expect(done.status).toBe(200);
  return { backupCodes: made.backupCodes, code };
}

describe("a new password set from a link, after ten wrong codes", () => {
  /** Someone at the code step, and the ways through it. */
  async function atCodeStep() {
    const pat = await member("Pat");
    const app = await setUpApp(pat);
    let password = PASSWORD;
    const tryCode = async (way: string, code: string) => {
      const signedIn = await post("/sign-in/email", {
        email: pat.email,
        password,
      });
      expect(signedIn.status).toBe(200);
      const path = `/two-factor/verify-${way}`;
      return (await post(path, { code }, cookiesFrom(signedIn))).status;
    };
    return {
      byApp: () => tryCode("totp", app.code()),
      byBackupCode: () => tryCode("backup-code", app.backupCodes.pop()!),
      /** Wrong codes until every kind is refused. */
      async tenWrong() {
        for (let i = 0; i < 10; i++) await tryCode("totp", "000000");
        expect(await tryCode("totp", "000000")).toBe(429);
        expect(await tryCode("backup-code", "wrong-codes")).toBe(429);
      },
      async setNewPassword(newPassword: string) {
        await post("/request-password-reset", {
          email: pat.email,
          redirectTo: "/reset-password",
        });
        const links = (await t.db.select().from(outbox)).flatMap((row) => {
          const { url } = row.payload as { url?: string };
          return url ? [url] : [];
        });
        const token = new URL(links.at(-1)!).pathname.split("/").pop();
        const set = await post("/reset-password", { token, newPassword });
        expect(set.status).toBe(200);
        password = newPassword;
      },
    };
  }

  it("lets them in at once with a backup code or the authenticator app", async () => {
    const pat = await atCodeStep();
    await pat.tenWrong();
    await pat.setNewPassword("a-new-password-1");
    expect(await pat.byBackupCode()).toBe(200);
    expect(await pat.byApp()).toBe(200);
  });

  it("does so only so often in a day", async () => {
    const pat = await atCodeStep();
    for (let i = 0; i < 3; i++) {
      await pat.tenWrong();
      await pat.setNewPassword(`a-new-password-${i}`);
    }
    await pat.tenWrong();
    await pat.setNewPassword("a-new-password-4");
    expect(await pat.byApp()).toBe(429);
    expect(await pat.byBackupCode()).toBe(429);
  });
});

/** The key inside an otpauth link is the secret in base32. */
function base32(text: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...text.replace(/=+$/, "")]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  return (bits.match(/.{8}/g) ?? [])
    .map((byte) => String.fromCharCode(parseInt(byte, 2)))
    .join("");
}

const sessionsOf = (accountId: string) =>
  t.db.select().from(sessions).where(eq(sessions.userId, accountId));
const resetEntries = () =>
  t.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "members.reset-two-step"));
const queued = () =>
  t.db.select().from(outbox).where(eq(outbox.kind, TWO_STEP_RESET_KIND));

async function expectUntouched(accountId: string) {
  const [account] = await t.db
    .select()
    .from(accounts)
    .where(eq(accounts.id, accountId));
  expect(account!.twoFactorEnabled).toBe(true);
  expect(
    await t.db
      .select()
      .from(twoFactors)
      .where(eq(twoFactors.userId, accountId)),
  ).toHaveLength(1);
  expect(await sessionsOf(accountId)).not.toHaveLength(0);
  expect(await resetEntries()).toHaveLength(0);
  expect(await queued()).toHaveLength(0);
}

it("takes away the app, the backup codes, remembered devices, sign-ins under way and every session, once, and logs and emails it", async () => {
  const lost = await member();
  const [backupCode] = await setUp(lost);
  const other = await member("Sam");
  await setUp(other);
  // Someone at the code step with the password when the reset happens.
  const waiting = cookiesFrom(await signIn(lost.email));
  const later = new Date("2027-05-01T00:00:00Z");
  await t.db.insert(verifications).values([
    {
      id: "trusted",
      identifier: "trust-device-abc",
      value: lost.accountId,
      expiresAt: later,
    },
    {
      id: "changing",
      identifier: `two-step-change-${lost.accountId}`,
      value: "{}",
      expiresAt: later,
    },
    {
      id: "others",
      identifier: "trust-device-def",
      value: other.accountId,
      expiresAt: later,
    },
    {
      id: "password-link",
      identifier: "reset-password:xyz",
      value: lost.accountId,
      expiresAt: later,
    },
  ]);
  await t.db.insert(pushSubscriptions).values({
    memberId: lost.id,
    endpoint: "https://fcm.googleapis.com/fcm/send/lost-phone",
    p256dh: "key",
    auth: "auth",
  });
  const by = await officer();

  const input = { memberId: lost.id };
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    ok: true,
    data: { changed: true, emailed: true },
  });
  // A second press, or a second officer, changes nothing more.
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    ok: true,
    data: { changed: false, emailed: false },
  });

  const [account] = await t.db
    .select()
    .from(accounts)
    .where(eq(accounts.id, lost.accountId));
  expect(account!.twoFactorEnabled).toBe(false);
  const kept = await t.db.select().from(twoFactors);
  expect(kept.map((row) => row.userId)).toEqual([other.accountId]);
  expect(await sessionsOf(lost.accountId)).toHaveLength(0);
  expect(await sessionsOf(other.accountId)).not.toHaveLength(0);
  expect(await t.db.select().from(pushSubscriptions)).toHaveLength(0);
  const left = (await t.db.select().from(verifications)).map((v) => v.id);
  expect(left).toContain("others");
  expect(left).toContain("password-link");
  expect(left).not.toContain("trusted");
  expect(left).not.toContain("changing");

  // The old backup code opens nothing, not even for the sign-in under way.
  unpinClock();
  expect(
    (
      await post(
        "/two-factor/verify-backup-code",
        { code: backupCode },
        waiting,
      )
    ).status,
  ).toBe(401);
  // Signing in takes them to setup, since it's required of them.
  const again = await (await signIn(lost.email)).json();
  expect(again).toMatchObject({ twoStepSetup: true });
  expect(again).not.toHaveProperty("twoFactorRedirect");

  const entries = await resetEntries();
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    actorMemberId: by.id,
    summary: "Reset a member's two-step sign-in",
    recordId: lost.id,
    recordName: "Jordan Lee",
  });
  expect(await queued()).toHaveLength(1);
});

it("clears a setup that used only emailed codes, which has no app to delete", async () => {
  const lost = await member();
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, lost.accountId));
  const by = await officer();
  expect(
    await resetTwoStep(t.db, by.actor, { memberId: lost.id }),
  ).toMatchObject({ ok: true, data: { changed: true } });
  const [account] = await t.db
    .select()
    .from(accounts)
    .where(eq(accounts.id, lost.accountId));
  expect(account!.twoFactorEnabled).toBe(false);
});

it("refuses a member without the permission, and nobody signed in", async () => {
  const lost = await member();
  await setUp(lost);
  const roster = await officer("manage-the-roster");
  const input = { memberId: lost.id };
  expect(await resetTwoStep(t.db, roster.actor, input)).toMatchObject({
    error: "forbidden",
  });
  expect(await resetTwoStep(t.db, null, input)).toMatchObject({
    error: "not-signed-in",
  });
  await expectUntouched(lost.accountId);
});

it("refuses your own, with the permission or as an admin", async () => {
  const by = await officer();
  unpinClock();
  await setUp(by);
  pinClock(NOW);
  const own = { memberId: by.id };
  expect(await resetTwoStep(t.db, by.actor, own)).toMatchObject({
    error: "forbidden",
  });
  await t.db.insert(admins).values({ memberId: by.id });
  expect(await resetTwoStep(t.db, by.actor, own)).toMatchObject({
    error: "forbidden",
  });
  await expectUntouched(by.accountId);
});

it("leaves an admin's to the system admin, whoever else asks", async () => {
  const lost = await member();
  await setUp(lost);
  await t.db.insert(admins).values({ memberId: lost.id });
  const by = await officer();
  const input = { memberId: lost.id };
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    error: "forbidden",
  });
  await t.db.insert(admins).values({ memberId: by.id });
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    error: "forbidden",
  });
  await expectUntouched(lost.accountId);

  expect(await resetAdminTwoStepAsSystemAdmin(t.db, input)).toMatchObject({
    ok: true,
    data: { changed: true },
  });
  expect(await sessionsOf(lost.accountId)).toHaveLength(0);
  const entries = await resetEntries();
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    actorMemberId: null,
    recordId: lost.id,
  });
});

it("leaves to the system admin anyone who can change permissions without being an admin", async () => {
  const lost = await officer("change-permissions");
  unpinClock();
  await setUp(lost);
  pinClock(NOW);
  const by = await officer();
  const input = { memberId: lost.id };
  expect((await twoStepResetOffer(t.db, lost.id))?.admin).toBe(true);
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    error: "forbidden",
  });
  await expectUntouched(lost.accountId);
  expect(await resetAdminTwoStepAsSystemAdmin(t.db, input)).toMatchObject({
    ok: true,
    data: { changed: true },
  });
});

it("drops a waiting email change and holds back a new one for 24 hours, whoever asks", async () => {
  const lost = await member();
  await setUp(lost);
  const by = await officer();
  const change = (email: string) =>
    changeMemberEmail(t.db, by.actor, { memberId: lost.id, email });
  expect(await change("before@example.test")).toMatchObject({ ok: true });
  expect(
    await resetTwoStep(t.db, by.actor, { memberId: lost.id }),
  ).toMatchObject({ ok: true });
  expect(await getPendingEmailChange(t.db, lost.id)).toBeNull();

  const said = /email can't change until Thu, Feb 11 at 8:00 PM, a day after/;
  expect(await change("after@example.test")).toMatchObject({
    fieldErrors: { email: [expect.stringMatching(said)] },
  });
  const own = { email: "after@example.test", password: PASSWORD };
  expect(await requestEmailChange(t.db, lost.actor, own)).toMatchObject({
    fieldErrors: { email: [expect.stringMatching(said)] },
  });

  pinClock(new Date(NOW.getTime() + DAY));
  expect(await change("after@example.test")).toMatchObject({ ok: true });
});

it("holds back an officer's reset for 24 hours after an officer's new sign-in email, not after the member's own", async () => {
  const lost = await member();
  await setUp(lost);
  const by = await officer();
  const reset = () => resetTwoStep(t.db, by.actor, { memberId: lost.id });
  const open = async () => {
    const rows = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, CONFIRM_KIND))
      .orderBy(outbox.createdAt);
    const { url } = rows.at(-1)!.payload as { url: string };
    return confirmEmailChange(t.db, url.slice(url.lastIndexOf("/") + 1));
  };
  await changeMemberEmail(t.db, by.actor, {
    memberId: lost.id,
    email: "chosen@example.test",
  });
  expect(await open()).toMatchObject({ ok: true });
  expect(await reset()).toMatchObject({
    fieldErrors: {
      memberId: [
        expect.stringMatching(
          /^Jordan's two-step sign-in can't be reset until Thu, Feb 11 at 8:00 PM, a day after/,
        ),
      ],
    },
  });
  const [account] = await t.db
    .select()
    .from(accounts)
    .where(eq(accounts.id, lost.accountId));
  expect(account!.twoFactorEnabled).toBe(true);

  pinClock(new Date(NOW.getTime() + DAY));
  await requestEmailChange(t.db, lost.actor, {
    email: "own@example.test",
    password: PASSWORD,
  });
  expect(await open()).toMatchObject({ ok: true });
  expect(await reset()).toMatchObject({ ok: true, data: { changed: true } });
});

it("gives the system admin only people who can change permissions to reset", async () => {
  const lost = await member();
  await setUp(lost);
  expect(
    await resetAdminTwoStepAsSystemAdmin(t.db, { memberId: lost.id }),
  ).toMatchObject({ error: "not-found" });
  await expectUntouched(lost.accountId);
});

it("answers not found for someone removed, someone with no account, and while the switch is off", async () => {
  const lost = await member();
  await setUp(lost);
  const by = await officer();
  const [noAccount] = await t.db
    .insert(members)
    .values({ firstName: "Ben", lastName: "Carter" })
    .returning();
  expect(
    await resetTwoStep(t.db, by.actor, { memberId: noAccount!.id }),
  ).toMatchObject({ error: "not-found" });

  await t.db
    .update(members)
    .set({ removedAt: NOW })
    .where(eq(members.id, lost.id));
  const input = { memberId: lost.id };
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    error: "not-found",
  });

  await t.db
    .update(members)
    .set({ removedAt: null })
    .where(eq(members.id, lost.id));
  await t.db
    .insert(featureSwitches)
    .values({ name: "force-password-reset", state: "off" });
  clearSwitchCache();
  expect(await resetTwoStep(t.db, by.actor, input)).toMatchObject({
    error: "not-found",
  });
  await expectUntouched(lost.accountId);
});

it("offers it only for someone who has set it up, and says what the dialog needs", async () => {
  const lost = await member();
  expect(await twoStepResetOffer(t.db, lost.id)).toBeNull();
  await setUp(lost);
  expect(await twoStepResetOffer(t.db, lost.id)).toEqual({
    firstName: "Jordan",
    admin: false,
    required: true,
    bouncing: null,
    held: null,
  });
  await setRule("off");
  await t.db.insert(admins).values({ memberId: lost.id });
  await t.db
    .update(members)
    .set({ emailBouncedAt: NOW })
    .where(eq(members.id, lost.id));
  expect(await twoStepResetOffer(t.db, lost.id)).toEqual({
    firstName: "Jordan",
    admin: true,
    required: false,
    bouncing: lost.email,
    held: null,
  });
});

it("emails the address the account had at the reset, saying who did it and how to stop someone else", async () => {
  const lost = await member();
  await setUp(lost);
  const by = await officer();
  await resetTwoStep(t.db, by.actor, { memberId: lost.id });
  // Moving the account to another address straight after can't hide it.
  await t.db
    .update(accounts)
    .set({ email: "someone-else@example.test" })
    .where(eq(accounts.id, lost.accountId));

  const send = async (row: typeof outbox.$inferSelect) => {
    const sent: Email[] = [];
    await sendTwoStepResetEmail(async ({ emails }) => {
      sent.push(...emails);
    })({ payload: row.payload, db: t.db, step: async (_name, run) => run() });
    return sent;
  };
  const [row] = await queued();
  const [email] = await send(row!);
  expect(email!.to.address).toBe(lost.email);
  expect(email!.subject).toMatch(/^Your .+ two-step sign-in was reset$/);
  expect(email!.text).toContain("Hi Jordan,");
  expect(email!.text).toContain(
    "Alex Lee reset your two-step sign-in on Wed, Feb 10 at 8:00 PM.",
  );
  expect(email!.text).toContain(
    "If you didn't ask for this, someone may know your password. Set a new one now:",
  );
  expect(email!.text).toContain(
    `${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n`,
  );
  expect(email!.after).toMatch(/talk to an officer\.<\/p>$/);

  const admin = await member("Riley");
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, admin.accountId));
  await t.db.insert(admins).values({ memberId: admin.id });
  await resetAdminTwoStepAsSystemAdmin(t.db, { memberId: admin.id });
  const [fromSystem] = await t.db
    .select()
    .from(outbox)
    .where(like(outbox.key, `${TWO_STEP_RESET_KIND}:${admin.id}:%`));
  expect((await send(fromSystem!))[0]!.text).toContain(
    "The system admin reset your two-step sign-in",
  );
});
