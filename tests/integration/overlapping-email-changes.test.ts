import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import {
  confirmEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change.ts";
import {
  changeMemberEmail,
  forcePasswordReset,
} from "@/server/actions/members.ts";
import { resetTwoStep } from "@/server/actions/two-step.ts";
import {
  accounts,
  admins,
  grants,
  members,
  outbox,
  rateLimits,
  rolePermissions,
  roles,
  sessions,
  terms,
} from "@/server/db/schema.ts";
import { getPendingEmailChange } from "@/server/email-change.ts";
import { RESET_EMAIL_KIND } from "@/server/email/password-reset.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// Changes to how members sign in, made at the same moment, on a real Postgres:
// they take turns, and both finish.

const PASSWORD = "a-long-made-up-password";
const SAVED = [
  "APP_SWITCHES",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
] as const;

describeOnPostgres("Overlapping changes of how members sign in", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  const saved: Record<string, string | undefined> = {};
  beforeEach(async () => {
    for (const key of SAVED) saved[key] = process.env[key];
    process.env.APP_SWITCHES = "on";
    process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    clearSwitchCache();
    t = await createPostgresDb();
  });
  afterEach(async () => {
    clearSwitchCache();
    for (const key of SAVED) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await t.close();
  });

  async function person(name: string) {
    const email = `${name}@example.test`;
    const { id: accountId } = await createAccount(t.db, {
      email,
      password: PASSWORD,
      name,
    });
    const [row] = await t.db
      .insert(members)
      .values({ firstName: name, lastName: "Lee", email, accountId })
      .returning();
    return { memberId: row!.id };
  }

  /** The token in the one link waiting to be sent. */
  async function waitingToken() {
    const links = (await t.db.select().from(outbox))
      .map((row) => (row.payload as { url?: string }).url)
      .filter((url) => url !== undefined);
    expect(links).toHaveLength(1);
    return links[0]!.slice(links[0]!.lastIndexOf("/") + 1);
  }

  async function accountOf({ memberId }: { memberId: string }) {
    const [row] = await t.db
      .select({ account: accounts })
      .from(members)
      .innerJoin(accounts, eq(accounts.id, members.accountId))
      .where(eq(members.id, memberId));
    return row!.account;
  }

  /** Signed in on two browsers. */
  async function signIn(accountId: string) {
    const at = new Date();
    await t.db.insert(sessions).values(
      ["phone", "laptop"].map((browser) => ({
        id: `${browser}-${accountId}`,
        token: `${browser}-token-${accountId}`,
        userId: accountId,
        createdAt: at,
        updatedAt: at,
        expiresAt: new Date(at.getTime() + 60 * 60 * 1000),
      })),
    );
  }

  const sessionsOf = (accountId: string) =>
    t.db.select().from(sessions).where(eq(sessions.userId, accountId));

  const setUpTwoStep = (accountId: string) =>
    t.db
      .update(accounts)
      .set({ twoFactorEnabled: true })
      .where(eq(accounts.id, accountId));

  /** Waits for both, and shows what one threw as its result. */
  async function both(
    first: Promise<{ ok: boolean }>,
    second: Promise<{ ok: boolean }>,
  ) {
    return (await Promise.allSettled([first, second])).map((settled) =>
      settled.status === "fulfilled"
        ? settled.value
        : {
            ok: false,
            threw: String(settled.reason?.cause ?? settled.reason),
          },
    );
  }

  const bothOk = [{ ok: true }, { ok: true }];

  it("lets both finish, whoever asks and in whichever order", async () => {
    const officer = await person("officer");
    await t.db.insert(admins).values(officer);
    const pat = await person("pat");
    const change = (i: number) =>
      changeMemberEmail(t.db, officer, {
        ...pat,
        email: `pat.${i}@example.test`,
      });
    const own = (i: number) =>
      requestEmailChange(t.db, pat, {
        email: `pat.own.${i}@example.test`,
        password: PASSWORD,
      });
    expect(await change(0)).toMatchObject({ ok: true });
    for (let i = 1; i <= 15; i++) {
      // Only the order they take turns in is asked about here.
      await t.db.delete(rateLimits);
      const [changed, again, byPat, patAgain] = await Promise.all([
        change(i),
        resendEmailChange(t.db, officer, pat),
        own(i),
        resendEmailChange(t.db, pat, pat),
      ]);
      for (const result of [changed, again, byPat, patAgain])
        expect(result).toMatchObject({ ok: true });
    }
    const [row] = await t.db
      .select()
      .from(members)
      .where(eq(members.id, pat.memberId));
    expect(row!.email).toBe("pat@example.test");
  }, 60_000);

  it("an officer changes the address while the member opens the link they were sent, and both finish", async () => {
    const officer = await person("officer");
    await t.db.insert(admins).values(officer);
    for (let i = 1; i <= 15; i++) {
      const sam = await person(`sam${i}`);
      const change = (email: string) =>
        changeMemberEmail(t.db, officer, { ...sam, email });
      // Only this round's link is left to read.
      await t.db.delete(outbox);
      await t.db.delete(rateLimits);
      expect(await change(`sam${i}.first@example.test`)).toMatchObject({
        ok: true,
      });
      const token = await waitingToken();

      const [changed, opened] = await Promise.all([
        change(`sam${i}.second@example.test`),
        confirmEmailChange(t.db, token),
      ]);

      expect(changed).toMatchObject({ ok: true });
      // Whichever went first: the link worked, or it had already stopped.
      if (!opened.ok) expect(opened).toEqual({ ok: false, error: "expired" });
      const [row] = await t.db
        .select()
        .from(members)
        .where(eq(members.id, sam.memberId));
      expect(row!.email).toBe(
        opened.ok ? `sam${i}.first@example.test` : `sam${i}@example.test`,
      );
    }
  }, 60_000);

  it("an officer forces a password reset while the member opens the link to a new email, and both finish", async () => {
    const officer = await person("officer");
    await t.db.insert(admins).values(officer);
    for (let i = 1; i <= 15; i++) {
      const sam = await person(`sam${i}`);
      const { id: accountId } = await accountOf(sam);
      const email = `sam${i}.new@example.test`;
      // Only this round's link is left to read.
      await t.db.delete(outbox);
      await t.db.delete(rateLimits);
      expect(
        await changeMemberEmail(t.db, officer, { ...sam, email }),
      ).toMatchObject({ ok: true });
      const token = await waitingToken();
      await signIn(accountId);
      await t.db.delete(outbox);

      const results = await both(
        forcePasswordReset(t.db, officer, sam),
        confirmEmailChange(t.db, token),
      );

      // A forced reset leaves the link working, whichever goes first.
      expect(results, `round ${i}`).toMatchObject(bothOk);
      const account = await accountOf(sam);
      expect(account.email).toBe(email);
      expect(account.passwordResetForcedAt).not.toBeNull();
      expect(await sessionsOf(accountId)).toHaveLength(0);
      const resetEmails = (await t.db.select().from(outbox)).filter(
        (row) => row.kind === RESET_EMAIL_KIND,
      );
      expect(resetEmails).toHaveLength(1);
    }
  }, 60_000);

  it("an officer forces a password reset while another resets the member's two-step sign-in, and both finish", async () => {
    const officer = await person("officer");
    await t.db.insert(admins).values(officer);
    const other = await person("other");
    await t.db.insert(admins).values(other);
    for (let i = 1; i <= 25; i++) {
      const sam = await person(`sam${i}`);
      const { id: accountId } = await accountOf(sam);
      await setUpTwoStep(accountId);
      await signIn(accountId);
      await t.db.delete(rateLimits);

      const results = await both(
        forcePasswordReset(t.db, officer, sam),
        resetTwoStep(t.db, other, sam),
      );

      expect(results, `round ${i}`).toMatchObject(bothOk);
      expect(results[1]).toMatchObject({ data: { changed: true } });
      const account = await accountOf(sam);
      expect(account.twoFactorEnabled).toBe(false);
      expect(account.twoStepResetAt).not.toBeNull();
      expect(account.passwordResetForcedAt).not.toBeNull();
      expect(await sessionsOf(accountId)).toHaveLength(0);
    }
  }, 60_000);

  it("an officer changes another's email while that one resets the first one's two-step sign-in, and both finish", async () => {
    const x = await person("xan");
    const y = await person("yael");
    // Enough for both actions, and no say over permissions, which would stop
    // anyone here changing their email.
    const [term] = await t.db
      .insert(terms)
      .values({
        name: "Every day",
        startsOn: "2000-01-01",
        endsOn: "2099-12-31",
        isCurrent: true,
      })
      .returning();
    const [role] = await t.db
      .insert(roles)
      .values({ name: "Sign-in help" })
      .returning();
    await t.db
      .insert(rolePermissions)
      .values({ roleId: role!.id, permission: "force-a-password-reset" });
    await t.db.insert(grants).values(
      [x, y].map(({ memberId }) => ({
        roleId: role!.id,
        termId: term!.id,
        memberId,
      })),
    );
    const { id: accountId } = await accountOf(x);
    for (let i = 1; i <= 25; i++) {
      const email = `yael.${i}@example.test`;
      await setUpTwoStep(accountId);
      await t.db.delete(rateLimits);

      const results = await both(
        changeMemberEmail(t.db, x, { ...y, email }),
        resetTwoStep(t.db, y, x),
      );

      expect(results, `round ${i}`).toMatchObject(bothOk);
      expect(results[1]).toMatchObject({ data: { changed: true } });
      expect(await getPendingEmailChange(t.db, y.memberId)).toMatchObject({
        email,
        requestedByMemberId: x.memberId,
      });
      expect((await accountOf(x)).twoFactorEnabled).toBe(false);
    }
  }, 60_000);
});
