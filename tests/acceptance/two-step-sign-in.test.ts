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
    if (kind === "app") {
      const res = await post("two-step/setup", { password: PASSWORD }, cookie);
      expect(res.status).toBe(200);
      uri = (await res.json()).totpURI;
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
      uri,
      atCodeStep,
      officerChangedEmail,
      changeEmail,
      sessionCount,
    };
  }

  return { post, setUp, emailedCode };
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
