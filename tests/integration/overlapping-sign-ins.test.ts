import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { forcePasswordReset } from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import {
  accounts,
  admins,
  auditLog,
  members,
  outbox,
  sessions,
  signInMethods,
} from "@/server/db/schema.ts";
import { RESET_EMAIL_KIND } from "@/server/email/password-reset.ts";
import { TWO_STEP_CODE_KIND } from "@/server/email/two-step-code.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { totpCode } from "@/server/totp.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// A password that's changed, or a reset an officer forces, while a member is
// partway through signing in or having their session replaced, through Better
// Auth's endpoints as the browser calls them, on a real Postgres so the two can
// happen at once.

const BASE = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password";
const NEW_PASSWORD = "another-long-made-up-password";
const LONG_AGO = new Date("2020-01-01T00:00:00Z");
/** The advisory lock a session waits on before it's saved, while a test holds it. */
const SAVING = 7_310_001;

type Kind = "emailed code" | "authenticator code" | "backup code";
type Member = { email: string; memberId: string; accountId: string };

/** The code an authenticator app shows for the key in an otpauth link. */
function appCode(uri: string, ahead: number) {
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
  return totpCode(key, Date.now() + ahead);
}

/** The next code along: the one used to set the app up isn't used again. */
const nextAppCode = (uri: string) => appCode(uri, 30_000);

/** The cookies an answer leaves in the browser: the last one of each name. */
function cookiesFrom(res: Response) {
  const kept = new Map(
    res.headers.getSetCookie().map((c) => {
      const [pair] = c.split(";");
      const at = pair!.indexOf("=");
      return [pair!.slice(0, at), pair!.slice(at + 1)];
    }),
  );
  return [...kept]
    .filter(([name, value]) => value && !name.includes("session_data"))
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

const setsSessionCookie = (res: Response) =>
  res.headers.getSetCookie().some((c) => /session_token=[^;]/.test(c));

describeOnPostgres("A password change or forced reset during a sign-in", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  let auth: ReturnType<typeof createAuth>;
  let officer: { memberId: string };
  let ip = 0;

  beforeEach(async () => {
    vi.stubEnv("APP_SWITCHES", "on");
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "integration-test-secret-0123456789abcdef",
    );
    vi.stubEnv("BETTER_AUTH_URL", BASE);
    vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "members-client-id");
    vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "members-client-secret");
    clearSwitchCache();
    t = await createPostgresDb();
    auth = createAuth(t.db);
    await saveTwoStepSettings(t.db, {
      everyone: "optional",
      admins: "optional",
      app: true,
      email: true,
    });
    const boss = await person("officer");
    officer = { memberId: boss.memberId };
    await t.db.insert(admins).values(officer);
    await t.db.execute(
      sql.raw(`
        create function wait_to_save() returns trigger language plpgsql as $$
        begin
          perform pg_advisory_xact_lock_shared(${SAVING});
          return new;
        end $$
      `),
    );
    await t.db.execute(
      sql.raw(`
        create trigger wait_to_save before insert on "session"
        for each row execute function wait_to_save()
      `),
    );
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    clearSwitchCache();
    await t.close();
  });

  async function person(name: string): Promise<Member> {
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
    return { email, memberId: row!.id, accountId };
  }

  /** A fresh address each time, so no limit on tries answers instead. */
  const from = () => `198.51.100.${++ip}`;
  const post = (path: string, body: unknown, cookie = "") =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE,
          "x-forwarded-for": from(),
          cookie,
        },
        body: JSON.stringify(body),
      }),
    );

  const signIn = ({ email }: Member, password = PASSWORD) =>
    post("/sign-in/email", { email, password });

  const sessionsOf = ({ accountId }: Member) =>
    t.db.select().from(sessions).where(eq(sessions.userId, accountId));

  async function lastSignedInAt({ accountId }: Member) {
    const [row] = await t.db
      .select({ at: accounts.lastSignedInAt })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    return row!.at;
  }

  const lastSignedInLongAgo = ({ accountId }: Member) =>
    t.db
      .update(accounts)
      .set({ lastSignedInAt: LONG_AGO })
      .where(eq(accounts.id, accountId));

  async function forceReset({ memberId }: Member) {
    expect(await forcePasswordReset(t.db, officer, { memberId })).toMatchObject(
      { ok: true },
    );
  }

  /**
   * Sends a request that signs someone in, and does `meanwhile` once it has
   * checked what was typed and is about to save the session.
   */
  async function beforeSessionIsSaved(
    request: () => Promise<Response>,
    meanwhile: () => Promise<void>,
  ) {
    const release = await t.hold({
      text: "select pg_advisory_xact_lock($1)",
      values: [SAVING],
    });
    let answer: Promise<Response>;
    try {
      answer = request();
      await t.heldUp(1);
      await meanwhile();
    } finally {
      await release();
    }
    return answer;
  }

  /** The stored password's hash is in none of these, nor in the audit log. */
  async function expectHashUnsaid({ accountId }: Member, ...bodies: string[]) {
    const methods = await t.db
      .select({ hash: signInMethods.password })
      .from(signInMethods)
      .where(eq(signInMethods.userId, accountId));
    const hash = methods.find((m) => m.hash)!.hash!;
    const audit = await t.db.select().from(auditLog);
    expect(JSON.stringify([bodies, audit])).not.toContain(hash);
  }

  async function expectRefused(
    res: Response,
    status: number,
    code: string,
    member: Member,
  ) {
    expect(res.status).toBe(status);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ code });
    expect(setsSessionCookie(res)).toBe(false);
    expect(await sessionsOf(member)).toHaveLength(0);
    await expectHashUnsaid(member, body);
  }

  async function expectSignedIn(res: Response, member: Member) {
    expect(res.status).toBe(200);
    expect(setsSessionCookie(res)).toBe(true);
    expect(await sessionsOf(member)).toHaveLength(1);
  }

  /** The cookie of a browser that has given the password and owes a code. */
  async function atCodeStep(member: Member, password = PASSWORD) {
    const res = await signIn(member, password);
    expect(res.status).toBe(200);
    expect(await res.clone().json()).toMatchObject({ twoFactorRedirect: true });
    return cookiesFrom(res);
  }

  const turnOnTwoStep = ({ accountId }: Member) =>
    t.db
      .update(accounts)
      .set({ twoFactorEnabled: true })
      .where(eq(accounts.id, accountId));

  /** Starts setting up an authenticator app, in a signed-in browser. */
  async function startSetUp(cookie: string) {
    const setup = await post("/two-step/setup", { password: PASSWORD }, cookie);
    expect(setup.status).toBe(200);
    const { totpURI, backupCodes } = (await setup.json()) as {
      totpURI: string;
      backupCodes: string[];
    };
    const finish = () =>
      post("/two-factor/verify-totp", { code: appCode(totpURI, 0) }, cookie);
    return { uri: totpURI, backup: backupCodes[0]!, finish };
  }

  /** Sets up an authenticator app, as the member does, then signs them out. */
  async function setUpApp(member: Member) {
    const app = await startSetUp(cookiesFrom(await signIn(member)));
    expect((await app.finish()).status).toBe(200);
    await t.db.delete(sessions).where(eq(sessions.userId, member.accountId));
    return app;
  }

  /** Changes the password in Settings, signing the other browsers out. */
  const changePassword = (cookie: string) =>
    post(
      "/change-password",
      {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
        revokeOtherSessions: true,
      },
      cookie,
    );

  /** Sets a new password with the link in the one reset email queued. */
  async function setNewPassword() {
    const [sent] = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, RESET_EMAIL_KIND));
    const link = new URL((sent!.payload as { url: string }).url);
    const set = await post("/reset-password", {
      token: link.pathname.split("/").pop(),
      newPassword: NEW_PASSWORD,
    });
    expect(set.status).toBe(200);
  }

  async function forgotPassword({ email }: Member) {
    expect((await post("/request-password-reset", { email })).status).toBe(200);
    await setNewPassword();
  }

  /**
   * A member with a second step of this kind, partway through signing in, and
   * the request that finishes it with a right code.
   */
  async function waitingForCode(kind: Kind) {
    const member = await person("sam");
    let code: string;
    let path: string;
    let cookie: string;
    if (kind === "emailed code") {
      await turnOnTwoStep(member);
      cookie = await atCodeStep(member);
      expect((await post("/two-factor/send-otp", {}, cookie)).status).toBe(200);
      const [sent] = await t.db
        .select()
        .from(outbox)
        .where(eq(outbox.kind, TWO_STEP_CODE_KIND));
      code = (sent!.payload as { code: string }).code;
      path = "/two-factor/verify-otp";
    } else {
      const app = await setUpApp(member);
      cookie = await atCodeStep(member);
      const usesApp = kind === "authenticator code";
      code = usesApp ? nextAppCode(app.uri) : app.backup;
      path = `/two-factor/${usesApp ? "verify-totp" : "verify-backup-code"}`;
    }
    return {
      member,
      cookie,
      finish: () => post(path, { code }, cookie),
    };
  }

  /** Signs in as the Google account the member connected, with Google faked. */
  async function signInWithGoogle(member: Member) {
    const sub = `google-${member.accountId}`;
    await t.db.insert(signInMethods).values({
      id: sub,
      accountId: sub,
      providerId: "google",
      userId: member.accountId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({
          access_token: "made-up-access",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "openid email profile",
        });
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return Response.json({
          sub,
          email: member.email,
          email_verified: true,
        });
      }
      throw new Error(`Nothing answers ${url}`);
    });
    const started = await post("/sign-in/social", {
      provider: "google",
      callbackURL: "/",
    });
    expect(started.status).toBe(200);
    const { url } = (await started.json()) as { url: string };
    const asked = new URL(url).searchParams;
    const back = new URL(asked.get("redirect_uri")!);
    back.searchParams.set("code", "made-up-code");
    back.searchParams.set("state", asked.get("state")!);
    return auth.handler(
      new Request(back, {
        headers: {
          "x-forwarded-for": from(),
          cookie: cookiesFrom(started),
        },
      }),
    );
  }

  it("refuses a sign-in whose password was checked just before an officer forced a reset", async () => {
    const sam = await person("sam");
    await lastSignedInLongAgo(sam);

    const res = await beforeSessionIsSaved(
      () => signIn(sam),
      () => forceReset(sam),
    );

    await expectRefused(res, 403, "PASSWORD_RESET_REQUIRED", sam);
    expect(await lastSignedInAt(sam)).toEqual(LONG_AGO);
  });

  it.each<Kind>(["emailed code", "authenticator code", "backup code"])(
    "a forced reset ends a sign-in waiting for its %s",
    async (kind) => {
      const { member, finish } = await waitingForCode(kind);
      await forceReset(member);
      await lastSignedInLongAgo(member);

      const res = await finish();

      await expectRefused(res, 401, "INVALID_TWO_FACTOR_COOKIE", member);
      expect(await lastSignedInAt(member)).toEqual(LONG_AGO);
    },
  );

  it("a forced reset ends a sign-in whose code is being checked", async () => {
    const { member, finish } = await waitingForCode("authenticator code");
    await lastSignedInLongAgo(member);

    const res = await beforeSessionIsSaved(finish, () => forceReset(member));

    await expectRefused(res, 401, "INVALID_TWO_FACTOR_COOKIE", member);
    expect(await lastSignedInAt(member)).toEqual(LONG_AGO);
  });

  async function expectSignedInByGoogle(res: Response, member: Member) {
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).not.toContain("error");
    expect(setsSessionCookie(res)).toBe(true);
    expect(await sessionsOf(member)).toHaveLength(1);
  }

  it("lets a member sign in with Google after a forced reset", async () => {
    const sam = await person("sam");
    await forceReset(sam);

    await expectSignedInByGoogle(await signInWithGoogle(sam), sam);
  });

  it("lets a member sign in with Google and then a code after a forced reset", async () => {
    const sam = await person("sam");
    await turnOnTwoStep(sam);
    await forceReset(sam);

    const back = await signInWithGoogle(sam);
    expect(back.headers.get("location")).toBe("/two-step");
    expect(await sessionsOf(sam)).toHaveLength(0);
    const cookie = cookiesFrom(back);
    expect((await post("/two-factor/send-otp", {}, cookie)).status).toBe(200);
    const [sent] = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, TWO_STEP_CODE_KIND));
    const { code } = sent!.payload as { code: string };

    await expectSignedIn(
      await post("/two-factor/verify-otp", { code }, cookie),
      sam,
    );
  });

  it("after a forced reset, the new password signs in and a code step left from the old one doesn't finish", async () => {
    const sam = await person("sam");
    const app = await setUpApp(sam);
    const old = await atCodeStep(sam);
    await forceReset(sam);
    await setNewPassword();

    await expectRefused(
      await post(
        "/two-factor/verify-totp",
        { code: nextAppCode(app.uri) },
        old,
      ),
      401,
      "INVALID_TWO_FACTOR_COOKIE",
      sam,
    );

    const cookie = await atCodeStep(sam, NEW_PASSWORD);
    await expectSignedIn(
      await post(
        "/two-factor/verify-totp",
        { code: nextAppCode(app.uri) },
        cookie,
      ),
      sam,
    );
  });

  it.each([
    ["from a Forgot password link", forgotPassword],
    [
      "after an officer forced a reset",
      async (member: Member) => {
        await forceReset(member);
        await setNewPassword();
      },
    ],
  ])(
    "refuses a sign-in with the old password when a new one is set %s before its session is saved",
    async (_, setPassword) => {
      const sam = await person("sam");
      await lastSignedInLongAgo(sam);

      const res = await beforeSessionIsSaved(
        () => signIn(sam),
        () => setPassword(sam),
      );

      await expectRefused(res, 401, "INVALID_EMAIL_OR_PASSWORD", sam);
      expect(await lastSignedInAt(sam)).toEqual(LONG_AGO);
      await expectSignedIn(await signIn(sam, NEW_PASSWORD), sam);
    },
  );

  it("a new password ends a sign-in whose code is being checked", async () => {
    const { member, finish } = await waitingForCode("authenticator code");

    const res = await beforeSessionIsSaved(finish, () =>
      forgotPassword(member),
    );

    await expectRefused(res, 401, "INVALID_TWO_FACTOR_COOKIE", member);
  });

  it("refuses a sign-in with the old password when it's changed in another browser before its session is saved", async () => {
    const sam = await person("sam");
    const other = cookiesFrom(await signIn(sam));
    let changing!: Promise<Response>;

    const res = await beforeSessionIsSaved(
      () => signIn(sam),
      async () => {
        changing = changePassword(other);
        // Its new password is saved by now, and its new session waits too.
        await t.heldUp(2);
      },
    );
    const changed = await changing;

    expect(res.status).toBe(401);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({
      code: "INVALID_EMAIL_OR_PASSWORD",
    });
    expect(setsSessionCookie(res)).toBe(false);
    // Only the browser that changed it is signed in.
    await expectSignedIn(changed, sam);
    await expectHashUnsaid(sam, body, await changed.text());
  });

  it("a forced reset ends the session replacing one whose password is being changed", async () => {
    const sam = await person("sam");
    const cookie = cookiesFrom(await signIn(sam));

    const res = await beforeSessionIsSaved(
      () => changePassword(cookie),
      () => forceReset(sam),
    );

    await expectRefused(res, 401, "INVALID_TWO_FACTOR_COOKIE", sam);
  });

  it("a forced reset ends the session replacing one that's finishing two-step setup", async () => {
    const sam = await person("sam");
    const { finish } = await startSetUp(cookiesFrom(await signIn(sam)));

    const res = await beforeSessionIsSaved(finish, () => forceReset(sam));

    await expectRefused(res, 401, "INVALID_TWO_FACTOR_COOKIE", sam);
    const [account] = await t.db
      .select({ twoStep: accounts.twoFactorEnabled })
      .from(accounts)
      .where(eq(accounts.id, sam.accountId));
    expect(account!.twoStep).toBe(false);
    await setNewPassword();
    const signedIn = await signIn(sam, NEW_PASSWORD);
    expect(await signedIn.clone().json()).not.toHaveProperty(
      "twoFactorRedirect",
    );
    await expectSignedIn(signedIn, sam);
  });

  it("a password change in another browser ends a sign-in waiting for its code", async () => {
    const sam = await person("sam");
    const app = await startSetUp(cookiesFrom(await signIn(sam)));
    const other = cookiesFrom(await app.finish());
    const waiting = await atCodeStep(sam);
    const changed = await changePassword(other);

    const res = await post(
      "/two-factor/verify-totp",
      { code: nextAppCode(app.uri) },
      waiting,
    );

    expect(res.status).toBe(401);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({
      code: "INVALID_TWO_FACTOR_COOKIE",
    });
    expect(setsSessionCookie(res)).toBe(false);
    // Only the browser that changed it is signed in.
    await expectSignedIn(changed, sam);
    await expectHashUnsaid(sam, body);
  });

  it("keeps a browser signed in when it changes its password or finishes two-step setup", async () => {
    const pat = await person("pat");
    const changed = await changePassword(cookiesFrom(await signIn(pat)));
    await expectSignedIn(changed, pat);
    await expectHashUnsaid(pat, await changed.text());

    const sam = await person("sam");
    const { finish } = await startSetUp(cookiesFrom(await signIn(sam)));
    const done = await finish();
    await expectSignedIn(done, sam);
    await expectHashUnsaid(sam, await done.text());
  });

  it("signs in an account with no password with Google while its session waits", async () => {
    const sam = await person("sam");
    await t.db
      .delete(signInMethods)
      .where(eq(signInMethods.userId, sam.accountId));

    const res = await beforeSessionIsSaved(
      () => signInWithGoogle(sam),
      async () => {},
    );

    await expectSignedInByGoogle(res, sam);
  });

  it("lets someone who signed in with Google after a forced reset finish two-step setup", async () => {
    const sam = await person("sam");
    await forceReset(sam);
    const back = await signInWithGoogle(sam);
    const { finish } = await startSetUp(cookiesFrom(back));

    await expectSignedIn(await finish(), sam);
  });

  it("notes when a member signed in, with a password alone and with a code", async () => {
    const pat = await person("pat");
    await lastSignedInLongAgo(pat);
    await expectSignedIn(await signIn(pat), pat);
    expect((await lastSignedInAt(pat))!.getTime()).toBeGreaterThan(
      LONG_AGO.getTime(),
    );

    const { member, finish } = await waitingForCode("emailed code");
    // Only what the code does is asked about here.
    await lastSignedInLongAgo(member);
    await expectSignedIn(await finish(), member);
    expect((await lastSignedInAt(member))!.getTime()).toBeGreaterThan(
      LONG_AGO.getTime(),
    );
  });

  it("leaves the last sign-in time as it was when a password or a code is refused", async () => {
    const pat = await person("pat");
    await lastSignedInLongAgo(pat);
    expect((await signIn(pat, NEW_PASSWORD)).status).toBe(401);
    await forceReset(pat);
    await expectRefused(await signIn(pat), 403, "PASSWORD_RESET_REQUIRED", pat);
    expect(await lastSignedInAt(pat)).toEqual(LONG_AGO);

    const { member, cookie } = await waitingForCode("emailed code");
    await lastSignedInLongAgo(member);
    const wrong = await post(
      "/two-factor/verify-otp",
      // Codes are all digits, so this is never the one sent.
      { code: "not-it" },
      cookie,
    );
    expect(wrong.status).toBe(401);
    expect(await sessionsOf(member)).toHaveLength(0);
    expect(await lastSignedInAt(member)).toEqual(LONG_AGO);
  });
});
