/* eslint-disable @typescript-eslint/no-explicit-any */
// Two-step sign-in, server side: which second steps are offered after an officer
// has changed someone's sign-in email, and what a new sign-in email ends. Vitest + PGlite, through Better Auth's
// own endpoints. The screens are in two-step-sign-in.spec.ts and
// two-step-sign-in.alone.spec.ts (Playwright).
//
// Every person here is made up.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier.slice("@root/".length));
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const HOUR = 60 * 60 * 1000;

const ENV_KEYS = ["APP_SWITCHES", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL = ORIGIN;
});
const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

type Kind = "app" | "email";

/** The code an authenticator app shows for the key in an otpauth link. */
async function appCode(uri: string, ahead = 0) {
  const { totpCode } = await load("@root/server/totp.ts");
  const bits = [...new URL(uri).searchParams.get("secret")!]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)),
  ).toString("utf8");
  return totpCode(key, Date.now() + ahead) as string;
}

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAuth } = await load("@root/server/auth.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const { saveTwoStepSettings } = await load("@root/server/two-step.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const auth = createAuth(db);
  await db
    .insert(s.featureSwitches)
    .values({ name: "two-step-sign-in", state: "everyone" });

  /** The kinds of second step the chapter allows. */
  const allow = (app: boolean, email: boolean) =>
    saveTwoStepSettings(db, {
      everyone: "optional",
      admins: "optional",
      app,
      email,
    });

  let ip = 0;
  const post = (path: string, body: unknown, cookie = "") =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          // A new address each time, so no rate limit answers instead.
          "x-forwarded-for": `192.0.2.${++ip}`,
          cookie,
        },
        body: JSON.stringify(body),
      }),
    ) as Promise<Response>;
  const cookiesFrom = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]!)
      .filter((c) => !c.endsWith("=") && !/session_data/.test(c))
      .join("; ");

  const emailedCode = async (accountId: string) => {
    const { rows } = await t.client.query(
      "select payload from outbox where payload->>'accountId' = $1 and payload->>'code' is not null order by created_at desc",
      [accountId],
    );
    return (rows[0] as { payload: { code: string } }).payload.code;
  };

  let n = 0;
  /** A member who has set up this kind of second step. */
  async function setUp(kind: Kind) {
    await allow(kind === "app", kind === "email");
    const email = `second-step${++n}@example.test`;
    const { id: accountId } = await createAccount(db, {
      email,
      password: PASSWORD,
      name: "Pat Rivera",
    });
    const [{ id: memberId }] = await db
      .insert(s.members)
      .values({ firstName: "Pat", lastName: "Rivera", email, accountId })
      .returning({ id: s.members.id });
    const signIn = async () => {
      const res = await post("sign-in/email", { email, password: PASSWORD });
      expect(res.status).toBe(200);
      return res;
    };
    const cookie = cookiesFrom(await signIn());
    let uri = "";
    let backupCodes: string[] = [];
    if (kind === "app") {
      const res = await post("two-step/setup", { password: PASSWORD }, cookie);
      expect(res.status).toBe(200);
      const set = await res.json();
      uri = set.totpURI;
      backupCodes = set.backupCodes;
      const done = await post(
        "two-factor/verify-totp",
        { code: await appCode(uri) },
        cookie,
      );
      expect(done.status).toBe(200);
    } else {
      expect((await post("two-factor/send-otp", {}, cookie)).status).toBe(200);
      const done = await post(
        "two-factor/verify-otp",
        { code: await emailedCode(accountId) },
        cookie,
      );
      expect(done.status).toBe(200);
    }
    // Both kinds allowed from here on.
    await allow(true, true);

    /** The cookie of a browser that has given the password and owes a code. */
    const atCodeStep = async () => {
      const res = await signIn();
      expect(await res.clone().json()).toMatchObject({
        twoFactorRedirect: true,
      });
      return cookiesFrom(res);
    };
    const officerChangedEmail = (hoursAgo: number) =>
      db
        .update(s.accounts)
        .set({
          emailChangedByOfficerAt: new Date(Date.now() - hoursAgo * HOUR),
        })
        .where(eq(s.accounts.id, accountId));
    /** Asks for a new sign-in email and opens the link sent to it. */
    const changeEmail = async (to: string) => {
      const { requestEmailChange, confirmEmailChange } = await load(
        "@root/server/actions/email-change.ts",
      );
      const asked = await requestEmailChange(
        db,
        { memberId },
        { email: to, password: PASSWORD },
      );
      expect(asked.ok, JSON.stringify(asked)).toBe(true);
      const { rows } = await t.client.query(
        "select payload::text as text from outbox where kind = 'email-change-confirm'",
      );
      const token = /\/confirm-email\/([^"\s\\?#]+)/.exec(
        (rows[0] as { text: string }).text,
      )![1]!;
      expect((await confirmEmailChange(db, token)).ok).toBe(true);
    };
    const sessionCount = async () =>
      (
        await db
          .select()
          .from(s.sessions)
          .where(eq(s.sessions.userId, accountId))
      ).length;
    return {
      accountId,
      email,
      uri,
      backupCodes,
      atCodeStep,
      officerChangedEmail,
      changeEmail,
      sessionCount,
    };
  }

  return { post, setUp, emailedCode, cookiesFrom, db, client: t.client };
}

describe("Emailed codes after an officer changes a sign-in email", () => {
  it("Confirm for 24 hours someone with an authenticator app can't have a code emailed or use one, and the app still works", async () => {
    const w = await world();
    const member = await w.setUp("app");
    await member.officerChangedEmail(23);
    const cookie = await member.atCodeStep();

    expect((await w.post("two-factor/send-otp", {}, cookie)).status).toBe(404);
    expect(
      (await w.post("two-factor/verify-otp", { code: "123456" }, cookie))
        .status,
    ).toBe(404);
    // The next code: the one used in setup isn't taken twice.
    const app = await w.post(
      "two-factor/verify-totp",
      { code: await appCode(member.uri, 30_000) },
      cookie,
    );
    expect(app.status).toBe(200);
  });

  it("Confirm after 24 hours someone with an authenticator app can have a code emailed again", async () => {
    const w = await world();
    const member = await w.setUp("app");
    await member.officerChangedEmail(25);
    const cookie = await member.atCodeStep();
    expect((await w.post("two-factor/send-otp", {}, cookie)).status).toBe(200);
  });

  it("Confirm someone set up with only emailed codes still gets them within those 24 hours", async () => {
    const w = await world();
    const member = await w.setUp("email");
    await member.officerChangedEmail(1);
    const cookie = await member.atCodeStep();

    expect((await w.post("two-factor/send-otp", {}, cookie)).status).toBe(200);
    const res = await w.post(
      "two-factor/verify-otp",
      { code: await w.emailedCode(member.accountId) },
      cookie,
    );
    expect(res.status).toBe(200);
  });
});

describe("A new sign-in email and a sign-in waiting for its code", () => {
  it("Confirm confirming a new email ends a sign-in that was waiting for a two-step code", async () => {
    const w = await world();
    const member = await w.setUp("app");
    const waiting = await member.atCodeStep();

    await member.changeEmail("new.address@example.test");

    const res = await w.post(
      "two-factor/verify-totp",
      { code: await appCode(member.uri, 30_000) },
      waiting,
    );
    expect(res.ok).toBe(false);
    expect(await member.sessionCount()).toBe(0);
  });
});

describe("The day's emailed codes", () => {
  it("Confirm a member whose day's codes someone used up sets a new password, signs in with it and gets a code, and the old password no longer works", async () => {
    const NEXT = "another-long-made-up-password";
    const w = await world();
    const member = await w.setUp("email");
    /** As if this long had passed since the first of the ten minutes' codes. */
    const tenMinutesOn = () =>
      w.client.query(
        `update rate_limit set last_request = last_request - 660000 where key = 'emailed-code|${member.accountId}'`,
      );

    // Someone who knows only the password asks for code after code.
    const theirs = await member.atCodeStep();
    let answer: Response;
    let sent = 0;
    do {
      await tenMinutesOn();
      answer = await w.post("two-factor/send-otp", {}, theirs);
    } while (answer.status === 200 && ++sent <= 20);
    expect(answer.status).toBe(429);
    expect(await answer.json()).toMatchObject({ code: "TOO_MANY_TODAY" });
    // All but the one that set it up.
    expect(sent).toBeGreaterThanOrEqual(19);
    expect(sent).toBeLessThanOrEqual(20);
    await tenMinutesOn();
    const own = await member.atCodeStep();
    expect((await w.post("two-factor/send-otp", {}, own)).status).toBe(429);

    const asked = await w.post("request-password-reset", {
      email: member.email,
      redirectTo: "/reset-password",
    });
    expect(asked.status).toBe(200);
    const { rows } = await w.client.query(
      "select payload->>'url' as url from outbox where kind = 'password-reset-email'",
    );
    const url = new URL((rows[0] as { url: string }).url);
    const set = await w.post("reset-password", {
      token: url.pathname.split("/").pop(),
      newPassword: NEXT,
    });
    expect(set.status).toBe(200);

    const signIn = (password: string) =>
      w.post("sign-in/email", { email: member.email, password });
    expect((await signIn(PASSWORD)).status).toBe(401);
    const res = await signIn(NEXT);
    expect(res.status).toBe(200);
    expect(await res.clone().json()).toMatchObject({ twoFactorRedirect: true });
    const waiting = w.cookiesFrom(res);
    expect((await w.post("two-factor/send-otp", {}, waiting)).status).toBe(200);
    const verified = await w.post(
      "two-factor/verify-otp",
      { code: await w.emailedCode(member.accountId) },
      waiting,
    );
    expect(verified.status).toBe(200);
  });
});

describe("A new password after too many wrong codes", () => {
  it("Confirm after ten wrong codes every kind of code is refused, and a new password from a link lets a backup code and the authenticator app work at once", async () => {
    const NEXT = "another-long-made-up-password";
    const w = await world();
    const member = await w.setUp("app");
    let password = PASSWORD;
    /** Signs in with the password, then tries this code. */
    const tryCode = async (way: string, code: string) => {
      const res = await w.post("sign-in/email", {
        email: member.email,
        password,
      });
      expect(res.status).toBe(200);
      return w.post(`two-factor/verify-${way}`, { code }, w.cookiesFrom(res));
    };

    for (let i = 0; i < 10; i++)
      expect((await tryCode("totp", "000000")).status).not.toBe(429);
    for (const [way, code] of [
      ["totp", await appCode(member.uri, 30_000)],
      ["backup-code", member.backupCodes[0]!],
      ["otp", "000000"],
    ])
      expect((await tryCode(way!, code!)).status, way).toBe(429);

    const asked = await w.post("request-password-reset", {
      email: member.email,
      redirectTo: "/reset-password",
    });
    expect(asked.status).toBe(200);
    const { rows } = await w.client.query(
      "select payload->>'url' as url from outbox where kind = 'password-reset-email'",
    );
    const url = new URL((rows[0] as { url: string }).url);
    const set = await w.post("reset-password", {
      token: url.pathname.split("/").pop(),
      newPassword: NEXT,
    });
    expect(set.status).toBe(200);
    password = NEXT;

    expect((await tryCode("backup-code", member.backupCodes[0]!)).status).toBe(
      200,
    );
    expect(
      (await tryCode("totp", await appCode(member.uri, 30_000))).status,
    ).toBe(200);
  });
});
