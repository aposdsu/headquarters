import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PUSH_DEVICE_HEADER } from "@/lib/push-device.ts";
import { SYSTEM_LOGIN, SYSTEM_LOGIN_HEADER } from "@/lib/sign-in.ts";
import { createAccount } from "@/server/accounts.ts";
import { confirmEmailChange } from "@/server/actions/email-change.ts";
import {
  changeMemberEmail,
  deleteAccount,
  forcePasswordReset,
  removeMember,
} from "@/server/actions/members.ts";
import {
  resetAdminTwoStepAsSystemAdmin,
  resetTwoStep,
} from "@/server/actions/two-step.ts";
import { createAuth } from "@/server/auth.ts";
import {
  accounts,
  admins,
  featureSwitches,
  members,
  outbox,
  pushSubscriptions,
  sessions,
  signInMethods,
} from "@/server/db/schema.ts";
import { CONFIRM_KIND } from "@/server/email-change.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { SIGN_IN_PROVIDER } from "@/server/google/sign-in.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { totpCode } from "@/server/totp.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Everything in HQ that ends sessions, and exactly what each one ends: which
// browsers stay signed in, which devices push still reaches, and which cookies
// the browser that asked is left with. Someone else is signed in throughout,
// with push on, and nothing ever touches them.

// Each test signs in several times, and checking a password is slow on purpose.
vi.setConfig({ testTimeout: 120_000 });

const BASE = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password";
const NEW_PASSWORD = "another-long-made-up-password";
const SYSTEM = { [SYSTEM_LOGIN_HEADER]: SYSTEM_LOGIN };

type Browser = {
  cookies: Map<string, string>;
  /** Its push address. */
  device: string;
};

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let bystander: Awaited<ReturnType<typeof person>>;
let n = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "test-members-client");
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "test-members-secret");
  clearSwitchCache();
  t = await createTestDb();
  auth = createAuth(t.db);
  for (const name of [
    "force-password-reset",
    "remove-members",
    "roster",
    "two-step-sign-in",
  ]) {
    await t.db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  await saveTwoStepSettings(t.db, {
    everyone: "optional",
    admins: "optional",
    app: true,
    email: true,
  });
  bystander = await person();
});
afterEach(async () => {
  try {
    await left(bystander, [bystander.here, bystander.elsewhere]);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    clearSwitchCache();
    await t.close();
  }
});

const post = (...of: [string, unknown, Browser?, Record<string, string>?]) =>
  call("POST", ...of);

/** One of Better Auth's endpoints, as this browser calls it. */
async function call(
  method: "GET" | "POST",
  path: string,
  body: unknown,
  browser?: Browser,
  headers: Record<string, string> = {},
) {
  const res = await auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        origin: BASE,
        // A new address each time, so no limit answers in place of the endpoint.
        "x-forwarded-for": `198.51.${++n >> 8}.${n & 255}`,
        cookie: [...(browser?.cookies ?? [])]
          .map(([name, value]) => `${name}=${value}`)
          .join("; "),
        ...(browser && { [PUSH_DEVICE_HEADER]: browser.device }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  if (browser) {
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(";") as [string];
      const at = pair.indexOf("=");
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)];
      if (!value || /max-age=0(;|$)/i.test(cookie)) {
        browser.cookies.delete(name);
      } else browser.cookies.set(name, value);
    }
  }
  return res;
}

async function signIn(
  who: { id?: string; email: string },
  password = PASSWORD,
  headers: Record<string, string> = {},
): Promise<Browser> {
  const browser: Browser = {
    cookies: new Map(),
    device: `https://fcm.googleapis.com/${++n}`,
  };
  const res = await post(
    "/sign-in/email",
    { email: who.email, password },
    browser,
    headers,
  );
  expect(res.status).toBe(200);
  if (who.id) {
    await t.db.insert(pushSubscriptions).values({
      memberId: who.id,
      endpoint: browser.device,
      p256dh: "key",
      auth: "auth",
    });
  }
  return browser;
}

/** Someone signed in on two browsers, with push on for each. */
async function person({ admin = false } = {}) {
  const email = `person-${++n}@example.test`;
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: PASSWORD,
    name: "Pat Rivera",
  });
  const [{ id }] = (await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Rivera", email, accountId })
    .returning({ id: members.id })) as [{ id: string }];
  if (admin) await t.db.insert(admins).values({ memberId: id });
  const here = await signIn({ id, email });
  const elsewhere = await signIn({ id, email });
  return { id, accountId, email, here, elsewhere, actor: { memberId: id } };
}

/** The session a browser's cookie names. */
const tokenOf = (browser: Browser) =>
  decodeURIComponent(
    browser.cookies.get("better-auth.session_token") ?? "",
  ).split(".")[0];

const cookiesOf = (browser: Browser) => [...browser.cookies.keys()].sort();

/** Asserts who is still signed in, and which devices push still reaches. */
async function left(
  who: { id: string; accountId: string },
  signedIn: Browser[],
  pushed: Browser[] = signedIn,
) {
  const rows = await t.db
    .select({ token: sessions.token })
    .from(sessions)
    .where(eq(sessions.userId, who.accountId));
  expect(rows.map((r) => r.token).sort()).toEqual(signedIn.map(tokenOf).sort());
  const devices = await t.db
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.memberId, who.id));
  expect(devices.map((d) => d.endpoint).sort()).toEqual(
    pushed.map((b) => b.device).sort(),
  );
}

const SIGNED_IN = ["better-auth.session_data", "better-auth.session_token"];

/** Starts setting up an authenticator app: the code it shows now. */
async function startTwoStep(
  browser: Browser,
  path = "/two-step/setup",
  password = PASSWORD,
) {
  const started = await post(path, { password }, browser);
  expect(started.status).toBe(200);
  const { totpURI } = (await started.json()) as { totpURI: string };
  // The key inside the link is the secret in base32.
  const bits = [...new URL(totpURI).searchParams.get("secret")!]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const secret = (bits.match(/.{8}/g) ?? [])
    .map((byte) => String.fromCharCode(parseInt(byte, 2)))
    .join("");
  return () => totpCode(secret);
}
const verify = (browser: Browser, code: string) =>
  post("/two-factor/verify-totp", { code }, browser);

async function setUpTwoStep(browser: Browser) {
  const code = await startTwoStep(browser);
  expect((await verify(browser, code())).status).toBe(200);
  return code;
}

it("changing the password keeps the browser that changed it, on a new session", async () => {
  const pat = await person();
  const before = tokenOf(pat.here);
  const change = {
    currentPassword: PASSWORD,
    newPassword: NEW_PASSWORD,
    revokeOtherSessions: true,
  };
  const wrong = { ...change, currentPassword: "not-the-password" };
  expect((await post("/change-password", wrong, pat.here)).status).toBe(400);
  await left(pat, [pat.here, pat.elsewhere]);

  expect((await post("/change-password", change, pat.here)).status).toBe(200);
  await left(pat, [pat.here]);
  expect(tokenOf(pat.here)).not.toBe(before);
  expect(cookiesOf(pat.here)).toEqual(SIGNED_IN);
});

it("changing the password without signing the others out ends nothing", async () => {
  const pat = await person();
  const res = await post(
    "/change-password",
    { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
    pat.here,
  );
  expect(res.status).toBe(200);
  await left(pat, [pat.here, pat.elsewhere]);
});

it("a new password from a reset link ends every session, the browser's that opened it too", async () => {
  const pat = await person();
  await post("/request-password-reset", { email: pat.email });
  await left(pat, [pat.here, pat.elsewhere]);
  const [queued] = await t.db
    .select()
    .from(outbox)
    .where(like(outbox.key, "%reset%"));
  const { url } = queued!.payload as { url: string };
  const token = new URL(url).pathname.split("/").pop();

  const res = await post(
    "/reset-password",
    { newPassword: NEW_PASSWORD, token },
    pat.here,
  );
  expect(res.status).toBe(200);
  await left(pat, []);
});

it("an officer's forced password reset ends every session, and none of the officer's", async () => {
  const officer = await person({ admin: true });
  const pat = await person();
  expect(
    await forcePasswordReset(t.db, officer.actor, { memberId: pat.id }),
  ).toMatchObject({ ok: true });
  await left(pat, []);
  await left(officer, [officer.here, officer.elsewhere]);

  const refused = await forcePasswordReset(t.db, pat.actor, {
    memberId: officer.id,
  });
  expect(refused.ok).toBe(false);
  await left(officer, [officer.here, officer.elsewhere]);
});

it("finishing two-step setup keeps the browser that did it, and a wrong code ends nothing", async () => {
  const pat = await person();
  const code = await startTwoStep(pat.here);
  expect((await verify(pat.here, "000000")).status).toBe(401);
  await left(pat, [pat.here, pat.elsewhere]);

  expect((await verify(pat.here, code())).status).toBe(200);
  await left(pat, [pat.here]);
  expect(cookiesOf(pat.here)).toEqual(SIGNED_IN);
});

it("a sign-in's own code ends none of the sessions there already", async () => {
  const pat = await person();
  const code = await setUpTwoStep(pat.here);
  const third = await signIn(pat);
  await left(pat, [pat.here], [pat.here, third]);
  expect(cookiesOf(third)).toEqual(["better-auth.two_factor"]);
  expect((await verify(third, code())).status).toBe(200);
  await left(pat, [pat.here, third]);
});

it("signing in with Google and two-step sign-in ends only the session Google just started", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "google-sign-in", state: "everyone" });
  clearSwitchCache();
  const pat = await person();
  await setUpTwoStep(pat.here);
  await t.db.insert(signInMethods).values({
    id: "pats-google",
    accountId: "google-sub",
    providerId: SIGN_IN_PROVIDER,
    userId: pat.accountId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const google = vi.fn(async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    return Response.json(
      url.startsWith("https://oauth2.googleapis.com/token")
        ? { access_token: "at", token_type: "Bearer", expires_in: 3600 }
        : { sub: "google-sub", email: pat.email, email_verified: true },
    );
  });
  vi.stubGlobal("fetch", google);

  const third: Browser = {
    cookies: new Map(),
    device: "https://fcm.googleapis.com/third",
  };
  const started = await post(
    "/sign-in/social",
    { provider: SIGN_IN_PROVIDER, callbackURL: "/" },
    third,
  );
  const { url } = (await started.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  const back = await call(
    "GET",
    `/callback/${SIGN_IN_PROVIDER}?${new URLSearchParams({ state, code: "c" })}`,
    undefined,
    third,
  );
  expect(back.headers.get("location")).toMatch(/\/two-step$/);
  expect(cookiesOf(third)).toContain("better-auth.two_factor");
  expect(cookiesOf(third)).not.toContain("better-auth.session_token");
  await left(pat, [pat.here]);
});

it("resetting two-step sign-in ends every session, by an officer or the system admin", async () => {
  const officer = await person({ admin: true });
  const pat = await person();
  await setUpTwoStep(pat.here);
  expect(
    await resetTwoStep(t.db, officer.actor, { memberId: pat.id }),
  ).toMatchObject({ ok: true, data: { changed: true } });
  await left(pat, []);
  // Nothing set up any more, so asking again ends nothing.
  const again = await signIn(pat);
  expect(
    await resetTwoStep(t.db, officer.actor, { memberId: pat.id }),
  ).toMatchObject({ ok: true, data: { changed: false } });
  await left(pat, [again]);

  await setUpTwoStep(officer.here);
  await left(officer, [officer.here]);
  expect(
    await resetAdminTwoStepAsSystemAdmin(t.db, { memberId: officer.id }),
  ).toMatchObject({ ok: true, data: { changed: true } });
  await left(officer, []);
});

it("a confirmed email change keeps only the browser that opened the link, when it's signed in", async () => {
  const officer = await person({ admin: true });
  const confirm = async (
    who: { id: string },
    email: string,
    browser?: { sessionId?: string; device?: string | null },
  ) => {
    await t.db.delete(outbox);
    expect(
      await changeMemberEmail(t.db, officer.actor, { memberId: who.id, email }),
    ).toMatchObject({ ok: true });
    const [queued] = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, CONFIRM_KIND));
    const { url } = queued!.payload as { url: string };
    const token = url.slice(url.lastIndexOf("/") + 1);
    expect(await confirmEmailChange(t.db, token, browser)).toMatchObject({
      ok: true,
    });
  };

  const pat = await person();
  const [here] = await t.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.token, tokenOf(pat.here)!));
  await confirm(pat, "pat.new@example.test", {
    sessionId: here!.id,
    device: pat.here.device,
  });
  await left(pat, [pat.here]);

  const sam = await person();
  await confirm(sam, "sam.new@example.test");
  await left(sam, []);
});

it("removing a member ends every session, and deleting an account leaves none", async () => {
  const officer = await person({ admin: true });
  const pat = await person();
  expect(
    await removeMember(t.db, officer.actor, { memberId: pat.id }),
  ).toMatchObject({ ok: true });
  await left(pat, []);

  const sam = await person();
  for (const { id } of [sam, pat]) {
    expect(
      await deleteAccount(t.db, officer.actor, { memberId: id }),
    ).toMatchObject({ ok: true, data: { changed: true } });
  }
  await left(sam, []);
  expect(await t.db.$count(accounts, eq(accounts.id, sam.accountId))).toBe(0);
  await left(officer, [officer.here, officer.elsewhere]);
});

it("a refused removal ends nothing", async () => {
  const officer = await person({ admin: true });
  expect(
    await removeMember(t.db, officer.actor, { memberId: officer.id }),
  ).toMatchObject({ ok: false });
  await left(officer, [officer.here, officer.elsewhere]);
});

it("a change undone after the sessions were ended brings them back", async () => {
  const officer = await person({ admin: true });
  // The only one who can change permissions would be locked out, which is
  // checked once the work is done.
  const refused = await forcePasswordReset(t.db, officer.actor, {
    memberId: officer.id,
  });
  expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
  await left(officer, [officer.here, officer.elsewhere]);
});

it("removing someone with no account stops push all the same", async () => {
  const officer = await person({ admin: true });
  const [guest] = await t.db
    .insert(members)
    .values({ firstName: "No", lastName: "Account" })
    .returning({ id: members.id });
  await t.db.insert(pushSubscriptions).values({
    memberId: guest!.id,
    endpoint: "https://fcm.googleapis.com/left-over",
    p256dh: "key",
    auth: "auth",
  });
  await removeMember(t.db, officer.actor, { memberId: guest!.id });
  await left({ id: guest!.id, accountId: "none" }, []);
});

it.each(["/revoke-session", "/revoke-sessions", "/revoke-other-sessions"])(
  "Better Auth's own %s isn't there, so it ends nothing",
  async (path) => {
    const pat = await person();
    const res = await post(path, { token: tokenOf(pat.elsewhere) }, pat.here);
    expect(res.status).toBe(404);
    await left(pat, [pat.here, pat.elsewhere]);
  },
);

it("signing out ends that browser's session and push only", async () => {
  const pat = await person();
  expect((await post("/sign-out", {}, pat.here)).status).toBe(200);
  await left(pat, [pat.elsewhere]);
  expect(cookiesOf(pat.here)).toEqual([]);
});

it("the system admin's setup keeps the browser that did it, and the recovery command ends them all", async () => {
  const admin = await recoverSystemAdmin(t.db, {
    email: "system@example.test",
  });
  const who = { id: bystander.id, accountId: admin.accountId };
  const here = await signIn({ email: admin.email }, admin.password, SYSTEM);
  await signIn({ email: admin.email }, admin.password, SYSTEM);
  const code = await startTwoStep(here, "/two-factor/enable", admin.password);
  expect((await verify(here, code())).status).toBe(200);
  const everyones = [bystander.here, bystander.elsewhere];
  await left(who, [here], everyones);
  expect(cookiesOf(here)).toEqual(SIGNED_IN);

  await recoverSystemAdmin(t.db, { reset: true });
  await left(who, [], everyones);
});
