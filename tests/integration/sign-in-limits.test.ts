import { randomUUID } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { asc, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { requestEmailChange } from "@/server/actions/email-change.ts";
import { forcePasswordReset } from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import { createSystemAuth } from "@/server/system-auth.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  featureSwitches,
  members,
  outbox,
  rateLimits,
  sessions,
  signInMethods,
  systemAdmins,
  systemAdminTwoFactors,
  twoFactors,
  verifications,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { dropOldTries } from "@/server/rate-limit.ts";
import { resetAdminTwoStepAsSystemAdmin } from "@/server/actions/two-step.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Limits on signing in, through the endpoints the browser calls: a room full of
// people behind one network address gets in, and guessing doesn't.

const BASE = "http://localhost:3000";
const PASSWORD = "a-member-password";
const ROOM = "203.0.113.7";
const MINUTE = 60_000;

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let start: number;

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  t = await createTestDb();
  auth = createAuth(t.db);
  start = Date.now();
  pinClock(new Date(start));
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  vi.unstubAllEnvs();
  await t.close();
});

const wait = (ms: number) => pinClock(new Date(now().getTime() + ms));

/** The same, to the system admins' own Better Auth. */
const postSystem = (path: string, body: unknown, from = ROOM, cookie = "") =>
  createSystemAuth(t.db).handler(
    new Request(`${BASE}/api/system-auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": from,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
const post = (path: string, body: unknown, from = ROOM, cookie = "") =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": from,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
const signIn = async (email: string, password = PASSWORD, from = ROOM) =>
  (await post("/sign-in/email", { email, password }, from)).status;
const ask = async (email: string, from = ROOM) =>
  (await post("/request-password-reset", { email }, from)).status;

const cookiesFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c!.endsWith("="))
    .join("; ");

/** Members with accounts, all with the one password. */
async function people(count: number): Promise<string[]> {
  const emails = Array.from(
    { length: count },
    (_, i) => `person-${i}@example.test`,
  );
  const { id } = await createAccount(t.db, {
    email: emails[0]!,
    password: PASSWORD,
    name: "Person 0",
  });
  const [method] = await t.db
    .select()
    .from(signInMethods)
    .where(eq(signInMethods.userId, id));
  const rest = emails.slice(1).map((email) => ({ email, id: randomUUID() }));
  if (rest.length) {
    await t.db
      .insert(accounts)
      .values(rest.map((r) => ({ ...r, name: "Person", emailVerified: true })));
    await t.db.insert(signInMethods).values(
      rest.map((r) => ({
        ...method!,
        id: randomUUID(),
        accountId: r.id,
        userId: r.id,
      })),
    );
  }
  await t.db.insert(members).values(
    [id, ...rest.map((r) => r.id)].map((accountId, i) => ({
      firstName: "Person",
      lastName: String(i),
      email: emails[i]!,
      accountId,
    })),
  );
  return emails;
}

describe("A meeting on one network", () => {
  it("lets 150 people in within five minutes, a third of them after a wrong password", async () => {
    const emails = await people(150);
    const got: number[] = [];
    for (const [i, email] of emails.entries()) {
      if (i % 3 === 0) expect(await signIn(email, "mistyped")).toBe(401);
      got.push(await signIn(email));
      wait(1_900);
    }
    expect(now().getTime() - start).toBeLessThan(5 * MINUTE);
    expect(got.filter((status) => status !== 200)).toEqual([]);
  }, 120_000);

  it("lets them in at once, too", async () => {
    const emails = await people(40);
    const got = await Promise.all(emails.map((email) => signIn(email)));
    expect(got.filter((status) => status !== 200)).toEqual([]);
  }, 60_000);

  it("counts a network's requests together, so made-up paths and addresses don't pile up", async () => {
    for (let i = 0; i < 20; i++) await post(`/made-up-${i}`, {});
    const keys = async () =>
      (await t.db.select().from(rateLimits)).map((r) => r.key).sort();
    expect(await keys()).toEqual([`flood|${ROOM}`]);
    const full = (key: string, count: number) => ({
      id: key,
      key: `${key}|${ROOM}`,
      count,
      lastRequest: now().getTime(),
    });
    await t.db
      .insert(rateLimits)
      .values([full("password-network", 300), full("reset-network", 200)]);
    for (let i = 0; i < 5; i++) {
      expect(await signIn(`made-up-${i}@example.test`)).toBe(429);
      expect(await ask(`made-up-${i}@example.test`)).toBe(429);
    }
    expect(await keys()).toHaveLength(3);
  });

  it("opens Google and answers reset links for all of them", async () => {
    const got: number[] = [];
    for (let i = 0; i < 150; i++) {
      got.push(await ask(`person-${i}@example.test`));
      // Switched off here, so not found: what matters is that it isn't refused.
      got.push(
        (await post("/sign-in/social", { provider: "google-sign-in" })).status,
      );
    }
    expect(got).not.toContain(429);
  }, 60_000);
});

describe("Guessing a password", () => {
  const guess = async (email: string, tries: number, from?: string) => {
    const got: number[] = [];
    for (let i = 0; i < tries; i++) {
      got.push(await signIn(email, `guess-${i}`, from));
    }
    return got;
  };

  it("stops at one account from one network, and the right password waits too, but not elsewhere", async () => {
    const [email, neighbour] = await people(2);
    expect(await guess(email!, 11)).toEqual([...Array(10).fill(401), 429]);
    expect(await signIn(email!)).toBe(429);
    // However it's typed.
    expect(await signIn(email!.toUpperCase())).toBe(429);
    expect(await signIn(email!, PASSWORD, "198.51.100.1")).toBe(200);
    expect(await signIn(neighbour!)).toBe(200);
    // Trying again doesn't make the wait longer.
    wait(9 * MINUTE);
    expect(await signIn(email!)).toBe(429);
    wait(MINUTE);
    expect(await signIn(email!)).toBe(200);
  });

  it("stops at one account from many networks", async () => {
    const [email] = await people(1);
    for (const n of [1, 2, 3]) {
      expect(await guess(email!, 10, `198.51.100.${n}`)).not.toContain(429);
    }
    expect(await signIn(email!, "guess", "198.51.100.4")).toBe(429);
  });

  it("answers the same for an address with no account", async () => {
    expect(await guess("nobody@example.test", 11)).toEqual([
      ...Array(10).fill(401),
      429,
    ]);
  });

  it("stops one network trying a password on many accounts", async () => {
    const [email] = await people(1);
    await t.db.insert(rateLimits).values({
      id: "network",
      key: `password-network|${ROOM}`,
      count: 299,
      lastRequest: now().getTime(),
    });
    expect(await signIn("one@example.test", "guess")).toBe(401);
    expect(await signIn("two@example.test", "guess")).toBe(429);
    // A refusal uses up none of an account's own tries.
    expect(await guess(email!, 12)).toEqual(Array(12).fill(429));
    wait(10 * MINUTE);
    expect(await signIn(email!)).toBe(200);
  });

  it("starts again once a new password is set", async () => {
    const [email] = await people(1);
    await guess(email!, 10);
    expect(await signIn(email!)).toBe(429);
    expect(await ask(email!, "198.51.100.9")).toBe(200);
    const [link] = await t.db.select().from(verifications);
    const token = link!.identifier.replace("reset-password:", "");
    const newPassword = "another-password";
    expect((await post("/reset-password", { newPassword, token })).status).toBe(
      200,
    );
    expect(await signIn(email!, newPassword)).toBe(200);
  });

  it("counts it with every other screen that asks for it", async () => {
    const [email] = await people(1);
    const cookie = cookiesFrom(
      await post("/sign-in/email", { email, password: PASSWORD }),
    );
    for (let i = 0; i < 10; i++) {
      const res = await post(
        "/change-password",
        { currentPassword: "guess", newPassword: "another-password" },
        ROOM,
        cookie,
      );
      expect(res.status).toBe(400);
    }
    const [member] = await t.db.select().from(members);
    expect(
      await requestEmailChange(
        t.db,
        { memberId: member!.id },
        { email: "new@example.test", password: PASSWORD },
      ),
    ).toMatchObject({
      fieldErrors: {
        password: ["Too many tries. Try again in a few minutes."],
      },
    });
  });

  it("starts again for a system admin the recovery command resets, and never holds up the member with that email", async () => {
    const made = await recoverSystemAdmin(t.db, {
      email: "admin@example.test",
    });
    const enter = async (password: string) =>
      (await postSystem("/sign-in/email", { email: made.email, password }))
        .status;
    for (let i = 0; i < 10; i++) await enter("guess");
    expect(await enter(made.password)).toBe(429);
    // The members' login counts its own wrong passwords for the address.
    expect(await signIn(made.email, "guess")).toBe(401);
    const { password } = await recoverSystemAdmin(t.db, { reset: true });
    expect(await enter(password)).toBe(200);
  });

  it("stops where someone signed in is asked for their password", async () => {
    const [email] = await people(1);
    const cookie = cookiesFrom(
      await post("/sign-in/email", { email, password: PASSWORD }),
    );
    const change = async (currentPassword: string, from: string) =>
      (
        await post(
          "/change-password",
          { currentPassword, newPassword: "another-password" },
          from,
          cookie,
        )
      ).status;
    for (let i = 0; i < 10; i++) {
      expect(await change("guess", `198.51.100.${i}`)).toBe(400);
    }
    expect(await change(PASSWORD, "198.51.100.50")).toBe(429);
    wait(10 * MINUTE);
    expect(await change(PASSWORD, "198.51.100.50")).toBe(200);
  });
});

describe("Changing a password", () => {
  const WRONG = "not-the-password";
  /** Someone signed in, and how they change their password from there. */
  async function changing() {
    const [email] = await people(1);
    let cookie = cookiesFrom(
      await post("/sign-in/email", { email, password: PASSWORD }),
    );
    let password = PASSWORD;
    return {
      email: email!,
      password: () => password,
      async change(
        newPassword: string | undefined,
        currentPassword = password,
      ) {
        const answer = await post(
          "/change-password",
          { currentPassword, newPassword, revokeOtherSessions: true },
          ROOM,
          cookie,
        );
        if (newPassword && answer.status === 200) {
          password = newPassword;
          cookie = cookiesFrom(answer);
        }
        return answer;
      },
      signedIn: async () =>
        (
          await auth.handler(
            new Request(
              `${BASE}/api/auth/get-session?disableCookieCache=true`,
              {
                headers: { cookie, "x-forwarded-for": ROOM },
              },
            ),
          )
        ).json(),
    };
  }
  const emails = async () => (await t.db.select().from(outbox)).length;

  it("works 10 times a day, and the next one changes nothing and signs nobody out", async () => {
    const me = await changing();
    for (let i = 0; i < 10; i++) {
      expect((await me.change(`new-password-${i}`)).status).toBe(200);
    }
    expect(await emails()).toBe(10);

    const refused = await me.change("one-too-many");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_TODAY" });
    expect(await emails()).toBe(10);
    expect(await me.signedIn()).toMatchObject({ user: { email: me.email } });
    expect(await signIn(me.email, me.password())).toBe(200);
    expect(await signIn(me.email, "one-too-many")).toBe(401);
    // The other way to a new password is still there.
    expect(await ask(me.email)).toBe(200);

    wait(24 * 60 * MINUTE);
    expect(await signIn(me.email, me.password())).toBe(200);
  });

  it("works again the next day", async () => {
    const me = await changing();
    for (let i = 0; i < 10; i++) await me.change(`new-password-${i}`);
    expect((await me.change("one-too-many")).status).toBe(429);
    wait(24 * 60 * MINUTE);
    expect((await me.change("the-next-day")).status).toBe(200);
  });

  it("doesn't count one that was refused", async () => {
    const me = await changing();
    for (let i = 0; i < 9; i++) await me.change(`new-password-${i}`);
    for (let i = 0; i < 3; i++) {
      expect((await me.change("a-new-password", WRONG)).status).toBe(400);
      expect((await me.change("short")).status).toBe(400);
      expect((await me.change("x".repeat(200))).status).toBe(400);
    }
    wait(10 * MINUTE);
    // Nor one with no new password in it at all.
    for (let i = 0; i < 3; i++)
      expect((await me.change(undefined)).status).toBe(400);
    wait(10 * MINUTE);
    expect((await me.change("the-tenth")).status).toBe(200);
    expect((await me.change("one-too-many")).status).toBe(429);
    // Nor does one refused for having none left.
    expect((await me.change("one-too-many")).status).toBe(429);
  });

  it("lets only one of two at once take the last", async () => {
    const me = await changing();
    for (let i = 0; i < 9; i++) await me.change(`new-password-${i}`);
    const both = await Promise.all([
      me.change("one-of-two"),
      me.change("two-of-two"),
    ]);
    expect(both.filter((a) => a.status === 429)).toHaveLength(1);
    expect(await emails()).toBeLessThanOrEqual(10);
  });
});

it("leaves a member's tries at their password as they were once the session asking has ended", async () => {
  const [email] = await people(1);
  const cookie = cookiesFrom(
    await post("/sign-in/email", { email, password: PASSWORD }),
  );
  const change = async (currentPassword: string, newPassword: string) =>
    (
      await post(
        "/change-password",
        { currentPassword, newPassword },
        ROOM,
        cookie,
      )
    ).status;
  const tries = async () =>
    (await t.db.select().from(rateLimits))
      .filter((r) => /^(own-password|password-change-today)\|/.test(r.key))
      .map((r) => [r.key.split("|")[0], r.count])
      .sort();
  const changedOnce = [
    ["own-password", 0],
    ["password-change-today", 1],
  ];
  expect(await change(PASSWORD, "another-password")).toBe(200);
  expect(await tries()).toEqual(changedOnce);

  await t.db.delete(sessions);

  for (let i = 0; i < 3; i++) {
    expect(await change("guess", "a-third-password")).toBe(401);
  }
  expect(await tries()).toEqual(changedOnce);
});

describe("Asking for a reset link", () => {
  it("sends one account only so many a day, and says so", async () => {
    const [email] = await people(1);
    for (let i = 0; i < 20; i++) {
      expect(await ask(email!)).toBe(200);
      if (i % 5 === 4) wait(15 * MINUTE);
    }
    const refused = await post("/request-password-reset", { email });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_TODAY" });
    expect(await t.db.select().from(outbox)).toHaveLength(20);
    wait(24 * 60 * MINUTE);
    expect(await ask(email!)).toBe(200);
  });
});

describe("An officer's reset", () => {
  it("goes out however many links were asked for, and starts the count again", async () => {
    await t.db
      .insert(featureSwitches)
      .values({ name: "force-password-reset", state: "everyone" });
    clearSwitchCache();
    const [, email] = await people(2);
    const [officer, member] = await t.db
      .select()
      .from(members)
      .orderBy(asc(members.lastName));
    await t.db.insert(admins).values({ memberId: officer!.id });
    for (let i = 0; i < 20; i++) {
      expect(await ask(email!)).toBe(200);
      if (i % 5 === 4) wait(15 * MINUTE);
    }
    expect(await ask(email!)).toBe(429);
    for (let i = 0; i < 10; i++) await signIn(email!, "guess");
    expect(await signIn(email!)).toBe(429);

    expect(
      await forcePasswordReset(
        t.db,
        { memberId: officer!.id },
        { memberId: member!.id },
      ),
    ).toMatchObject({ ok: true });
    expect(await t.db.select().from(outbox)).toHaveLength(21);
    // The old password is told it was reset, not to wait.
    expect(await signIn(email!)).not.toBe(429);
  });
});

const WRONG = "That's not your password.";
const TOO_MANY = "Too many tries. Try again in a few minutes.";

/** What a screen that asks for the password says to this one. */
async function passwordAnswer(
  memberId: string,
  email: string,
  password: string,
) {
  const result = await requestEmailChange(
    t.db,
    { memberId },
    { email, password },
  );
  if (result.ok) return "right";
  return result.error === "invalid-input"
    ? result.fieldErrors.password?.[0]
    : result.error;
}

describe("Asking for the password again before a change", () => {
  it("counts wrong ones with every other screen that asks, and no right one", async () => {
    const [email] = await people(1);
    const [member] = await t.db.select().from(members);
    // Their own address, while their record has another, asks for the password
    // and sends no link.
    const tried = async (password: string) => {
      await t.db.update(members).set({ email: "old@example.test" });
      return passwordAnswer(member!.id, email!, password);
    };
    const cookie = cookiesFrom(
      await post("/sign-in/email", { email, password: PASSWORD }),
    );
    for (let i = 0; i < 12; i++) expect(await tried(PASSWORD)).toBe("right");

    for (let i = 0; i < 5; i++) expect(await tried("guess")).toBe(WRONG);
    for (let i = 0; i < 5; i++) {
      const res = await post(
        "/change-password",
        { currentPassword: "guess", newPassword: "another-member-password" },
        ROOM,
        cookie,
      );
      expect(res.status).toBe(400);
    }

    expect(await tried(PASSWORD)).toBe(TOO_MANY);
    const setUp = await post(
      "/two-step/setup",
      { password: PASSWORD },
      ROOM,
      cookie,
    );
    expect(setUp.status).toBe(429);
    wait(10 * MINUTE);
    expect(await tried(PASSWORD)).toBe("right");
  });

  it("is wrong for an account with no password", async () => {
    await t.db
      .insert(accounts)
      .values({ id: "no-password", name: "Pat", email: "pat@example.test" });
    const [member] = await t.db
      .insert(members)
      .values({
        firstName: "Pat",
        lastName: "Doe",
        email: "old@example.test",
        accountId: "no-password",
      })
      .returning();
    expect(await passwordAnswer(member!.id, "pat@example.test", PASSWORD)).toBe(
      WRONG,
    );
  });
});

describe("Two-step codes", () => {
  /** Someone at the code step, with emailed codes and an authenticator app. */
  async function atCodeStep(otherMembers = 0) {
    const [email, ...others] = await people(1 + otherMembers);
    const [account] = await t.db
      .select()
      .from(accounts)
      .where(eq(accounts.email, email!));
    await t.db.insert(twoFactors).values({
      id: "app",
      userId: account!.id,
      secret: "made-up",
      backupCodes: "made-up",
    });
    await t.db
      .update(accounts)
      .set({ twoFactorEnabled: true })
      .where(eq(accounts.id, account!.id));
    await saveTwoStepSettings(t.db, {
      everyone: "required",
      admins: "required",
      app: true,
      email: true,
    });
    const cookie = async () =>
      cookiesFrom(await post("/sign-in/email", { email, password: PASSWORD }));
    return { cookie, id: account!.id, email: email!, others };
  }

  it("emails only so many, whoever's browser asks, and leaves the other ways in", async () => {
    const { cookie } = await atCodeStep();
    const got: number[] = [];
    for (let i = 0; i < 6; i++) {
      // A new sign-in each time, from somewhere else.
      const from = `198.51.100.${i}`;
      got.push(
        (await post("/two-factor/send-otp", {}, from, await cookie())).status,
      );
    }
    expect(got).toEqual([200, 200, 200, 200, 200, 429]);
    const backup = await post(
      "/two-factor/verify-backup-code",
      { code: "wrong" },
      ROOM,
      await cookie(),
    );
    expect(backup.status).not.toBe(429);
    wait(10 * MINUTE);
    expect(
      (await post("/two-factor/send-otp", {}, ROOM, await cookie())).status,
    ).toBe(200);
  });

  /**
   * As if `ms` had gone by for the counts. The clock stays: Better Auth ends a
   * waiting code step by the real one.
   */
  const pass = (ms: number) =>
    t.db
      .update(rateLimits)
      .set({ lastRequest: sql`${rateLimits.lastRequest} - ${ms}::bigint` });
  /** Asks for codes as fast as they're allowed, until the day's are used up. */
  async function takeTheDays(cookie: () => Promise<string>) {
    for (let sent = 0; ;) {
      const res = await post("/two-factor/send-otp", {}, ROOM, await cookie());
      if (res.status === 200) sent++;
      else if (((await res.json()) as { code?: string }).code) {
        expect(res.status).toBe(429);
        return sent;
      } else await pass(10 * MINUTE);
    }
  }
  /** Sets a new password from a link asked for, as the member's own mailbox gets it. */
  async function setNewPassword(email: string, newPassword: string) {
    expect(await ask(email)).toBe(200);
    const links = (await t.db.select().from(outbox)).flatMap((row) => {
      const { url } = row.payload as { url?: string };
      return url ? [url] : [];
    });
    const token = new URL(links.at(-1)!).pathname.split("/").pop();
    expect((await post("/reset-password", { token, newPassword })).status).toBe(
      200,
    );
  }

  it("emails only so many a day, says so, and leaves the other ways in", async () => {
    const { cookie } = await atCodeStep();
    expect(await takeTheDays(cookie)).toBe(20);
    const refused = await post(
      "/two-factor/send-otp",
      {},
      ROOM,
      await cookie(),
    );
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_TODAY" });
    for (const way of ["totp", "backup-code"]) {
      const tried = await post(
        `/two-factor/verify-${way}`,
        { code: "000000" },
        ROOM,
        await cookie(),
      );
      expect(tried.status).not.toBe(429);
    }
    await pass(24 * 60 * MINUTE);
    expect(
      (await post("/two-factor/send-otp", {}, ROOM, await cookie())).status,
    ).toBe(200);
  });

  it("starts the day's again with a new password, which the old one doesn't get", async () => {
    const { cookie, email } = await atCodeStep();
    expect(await takeTheDays(cookie)).toBe(20);
    await setNewPassword(email, "a-new-password");
    expect(await signIn(email)).toBe(401);
    const back = cookiesFrom(
      await post("/sign-in/email", { email, password: "a-new-password" }),
    );
    expect((await post("/two-factor/send-otp", {}, ROOM, back)).status).toBe(
      200,
    );
  });

  it("starts them again only so often", async () => {
    const { email } = await atCodeStep();
    let password = PASSWORD;
    let sent = 0;
    for (let i = 0; i < 6; i++) {
      sent += await takeTheDays(async () =>
        cookiesFrom(await post("/sign-in/email", { email, password })),
      );
      password = `new-password-${i}`;
      await setNewPassword(email, password);
    }
    expect(sent).toBe(80);
  });

  it("starts them again after an officer's two-step reset", async () => {
    const { cookie, id } = await atCodeStep();
    await takeTheDays(cookie);
    const [member] = await t.db
      .select()
      .from(members)
      .where(eq(members.accountId, id));
    await t.db.insert(admins).values({ memberId: member!.id });
    await resetAdminTwoStepAsSystemAdmin(t.db, { memberId: member!.id });
    const counts = (await t.db.select().from(rateLimits)).map((r) => r.key);
    expect(counts.filter((key) => key.includes("emailed-code"))).toEqual([]);
  });

  it("emails none for the system admin's login", async () => {
    await atCodeStep();
    const { email, password, systemAdminId } = await recoverSystemAdmin(t.db, {
      email: "system@example.test",
    });
    await t.db.insert(systemAdminTwoFactors).values({
      id: "system",
      userId: systemAdminId,
      secret: "made-up",
      backupCodes: "made-up",
    });
    await t.db.update(systemAdmins).set({ twoFactorEnabled: true });
    const waiting = await postSystem("/sign-in/email", { email, password });
    expect(waiting.status).toBe(200);
    expect(
      (await postSystem("/two-factor/send-otp", {}, ROOM, cookiesFrom(waiting)))
        .status,
    ).toBe(404);
  });

  it("checks only so many wrong ones for someone with only emailed codes", async () => {
    const { cookie, id } = await atCodeStep();
    await t.db.delete(twoFactors).where(eq(twoFactors.userId, id));
    const got: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await post(
        "/two-factor/verify-otp",
        { code: "000000" },
        `198.51.100.${i}`,
        await cookie(),
      );
      got.push(res.status);
    }
    expect(got.slice(0, 10)).not.toContain(429);
    expect(got[10]).toBe(429);
  });

  describe("limits on sign-in codes follow the account the code is for", () => {
    /** The cookies of a session for each, every one of them ended since. */
    async function endedSessions(emails: string[]) {
      const cookies: string[] = [];
      for (const [i, email] of emails.entries()) {
        const body = { email, password: PASSWORD };
        const res = await post("/sign-in/email", body, `192.0.2.${i}`);
        const cookie = cookiesFrom(res);
        expect(cookie).toContain("better-auth.session_token=");
        expect(cookie).toContain("better-auth.session_data=");
        cookies.push(cookie);
      }
      await t.db.delete(sessions);
      return cookies;
    }
    const countsFor = async (prefix: string) =>
      (await t.db.select().from(rateLimits))
        .filter((r) => r.key.startsWith(prefix))
        .map((r) => [r.key, r.count])
        .sort();

    it("counts emailed codes when the browser also holds an ended session", async () => {
      const { cookie, id, others } = await atCodeStep(6);
      const got: number[] = [];
      for (const [i, ended] of (await endedSessions(others)).entries()) {
        const both = `${ended}; ${await cookie()}`;
        const from = `198.51.100.${i}`;
        got.push((await post("/two-factor/send-otp", {}, from, both)).status);
      }
      expect(got).toEqual([200, 200, 200, 200, 200, 429]);
      expect(await t.db.select().from(outbox)).toHaveLength(5);
      expect(await countsFor("emailed-code")).toEqual([
        [`emailed-code-today|${id}`, 5],
        [`emailed-code|${id}`, 5],
      ]);
    });

    it("counts wrong authenticator codes when the browser also holds an ended session", async () => {
      const { cookie, id, others } = await atCodeStep(11);
      await t.db.update(twoFactors).set({
        secret: await symmetricEncrypt({
          key: process.env.BETTER_AUTH_SECRET!,
          data: "an-authenticator-secret",
        }),
      });
      const got: number[] = [];
      let last: unknown;
      for (const [i, ended] of (await endedSessions(others)).entries()) {
        // Better Auth's own lock is cleared, so only HQ's count can refuse.
        await t.db
          .update(twoFactors)
          .set({ failedVerificationCount: 0, lockedUntil: null });
        const res = await post(
          "/two-factor/verify-totp",
          { code: "000000" },
          `198.51.100.${i}`,
          `${ended}; ${await cookie()}`,
        );
        got.push(res.status);
        last = await res.json();
      }
      expect(got).toEqual([...Array(10).fill(401), 429]);
      expect(last).toMatchObject({ message: "Too many tries" });
      expect(await countsFor("code|")).toEqual([
        [`code|/two-factor/verify-totp|${id}`, 10],
      ]);
    });

    it("counts a signed-in member's emailed codes as their own", async () => {
      const [email] = await people(1);
      await saveTwoStepSettings(t.db, {
        everyone: "required",
        admins: "required",
        app: true,
        email: true,
      });
      const signedIn = cookiesFrom(
        await post("/sign-in/email", { email, password: PASSWORD }),
      );
      const got: number[] = [];
      for (let i = 0; i < 6; i++) {
        const from = `198.51.100.${i}`;
        const res = await post("/two-factor/send-otp", {}, from, signedIn);
        got.push(res.status);
      }
      expect(got).toEqual([200, 200, 200, 200, 200, 429]);
      const [account] = await t.db.select().from(accounts);
      expect(await countsFor("emailed-code")).toEqual([
        [`emailed-code-today|${account!.id}`, 5],
        [`emailed-code|${account!.id}`, 5],
      ]);
    });
  });
});

it("drops the counts whose time is over in the daily sweep, and keeps the rest", async () => {
  const at = now().getTime();
  await t.db.insert(rateLimits).values([
    { id: "old", key: "old", count: 1, lastRequest: at - 24 * 60 * MINUTE - 1 },
    { id: "today", key: "today", count: 1, lastRequest: at - MINUTE },
  ]);
  await dropOldTries({ db: t.db, qstash: null });
  expect((await t.db.select().from(rateLimits)).map((r) => r.id)).toEqual([
    "today",
  ]);
});
