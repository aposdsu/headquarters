// Acceptance tests for ended sessions: once a session is ended, however that
// happens, it stops working at once, although the browser still holds a signed
// cookie with a cached copy of it that would otherwise be trusted for a few
// minutes. Every sign-in here is Better Auth's own, and every request sends
// that cached copy (`session_data`) along with the session cookie.
// Vitest + PGlite. The screens are in sign-in.spec.ts (Playwright).

import { createHmac } from "node:crypto";
import { isAPIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { getActor } from "@/server/actions/actor.ts";
import { forcePasswordReset, removeMember } from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import {
  admins,
  featureSwitches,
  members,
  outbox,
  sessions,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { getSignedInTwoStep } from "@/server/session.ts";
import { SYSTEM_LOGIN, SYSTEM_LOGIN_HEADER } from "@/lib/sign-in.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Each test makes accounts with real password hashes and signs in more than
// once, which is slow.
vi.setConfig({ testTimeout: 120_000 });

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const NEW_PASSWORD = "another-long-made-up-password";

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "test-members-client");
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "test-members-secret");
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

/** One browser's cookies, kept up to date from each answer as a browser would. */
type Browser = Map<string, string>;

const cookieHeader = (browser: Browser) =>
  [...browser].map(([name, value]) => `${name}=${value}`).join("; ");

function keepCookies(browser: Browser, res: Response) {
  for (const cookie of res.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at);
    const value = pair.slice(at + 1);
    if (!value || /max-age=0(;|$)/i.test(cookie)) browser.delete(name);
    else browser.set(name, value);
  }
}

const hasCachedSession = (browser: Browser) =>
  [...browser.keys()].some((name) => name.includes("session_data"));

/** RFC 6238's 6-digit code for a base32 key, now. */
function totp(base32: string) {
  let bits = "";
  for (const c of base32.replace(/=+$/, "").toUpperCase()) {
    bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
      .indexOf(c)
      .toString(2)
      .padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db, client } = t;
  const auth = createAuth(db);
  await db
    .insert(featureSwitches)
    .values(
      [
        "force-password-reset",
        "remove-members",
        "roster",
        "two-step-sign-in",
        "google-sign-in",
        "calendar-reading",
      ].map((name) => ({ name, state: "everyone" as const })),
    );

  let ip = 0;
  /** Better Auth's endpoint, as this browser calls it. */
  async function post(
    browser: Browser,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) {
    const res = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          // A new address each time, so the per-address rate limits don't
          // answer instead of the session check.
          "x-forwarded-for": `203.0.113.${++ip}`,
          cookie: cookieHeader(browser),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
    keepCookies(browser, res);
    return res;
  }

  let n = 0;
  async function member() {
    const email = `member${++n}@example.test`;
    const { id: accountId } = await createAccount(db, {
      email,
      password: PASSWORD,
      name: "Pat Rivera",
    });
    const [{ id }] = await db
      .insert(members)
      .values({ firstName: "Pat", lastName: "Rivera", email, accountId })
      .returning({ id: members.id });
    return { id, accountId, email };
  }
  async function officer() {
    const m = await member();
    await db.insert(admins).values({ memberId: m.id });
    return { memberId: m.id };
  }

  /** A new browser signed in with a password, holding the cached session too. */
  async function signIn(
    email: string,
    password = PASSWORD,
    headers: Record<string, string> = {},
  ) {
    const browser: Browser = new Map();
    const res = await post(
      browser,
      "/sign-in/email",
      { email, password },
      headers,
    );
    expect(res.status).toBe(200);
    expect(hasCachedSession(browser), "a cached session cookie").toBe(true);
    return browser;
  }

  /** Who a page, action or route handler would run for, given these cookies. */
  const actorFor = (browser: Browser) =>
    getActor(new Headers({ cookie: cookieHeader(browser) }), db, (h) =>
      getSignedInTwoStep(h, auth),
    );

  const sessionsOf = (accountId: string) =>
    db.select().from(sessions).where(eq(sessions.userId, accountId));

  const changePassword = (browser: Browser) =>
    post(browser, "/change-password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
      revokeOtherSessions: true,
    });

  return {
    db,
    client,
    auth,
    post,
    member,
    officer,
    signIn,
    actorFor,
    sessionsOf,
    changePassword,
  };
}

describe("A session that was ended stops working at once", () => {
  it("Confirm changing the password refuses the other device at once and keeps the device that changed it signed in", async () => {
    const w = await world();
    const m = await w.member();
    const here = await w.signIn(m.email);
    const other = await w.signIn(m.email);
    expect(await w.actorFor(other)).toEqual({ memberId: m.id });

    expect((await w.changePassword(here)).status).toBe(200);
    expect(await w.sessionsOf(m.accountId)).toHaveLength(1);

    expect(await w.actorFor(other)).toBeNull();
    expect(await w.actorFor(here)).toEqual({ memberId: m.id });
  });

  it("Confirm an officer forcing a password reset stops the member's sessions at once and leaves the officer's", async () => {
    const w = await world();
    const officer = await w.officer();
    const m = await w.member();
    const first = await w.signIn(m.email);
    const second = await w.signIn(m.email);
    const bystander = await w.member();
    const theirs = await w.signIn(bystander.email);

    const result = await forcePasswordReset(w.db, officer, { memberId: m.id });
    expect(result.ok, JSON.stringify(result)).toBe(true);

    expect(await w.actorFor(first)).toBeNull();
    expect(await w.actorFor(second)).toBeNull();
    expect(await w.actorFor(theirs)).toEqual({ memberId: bystander.id });
  });

  it("Confirm removing a member stops their sessions at once and leaves other members signed in", async () => {
    const w = await world();
    const officer = await w.officer();
    const m = await w.member();
    const theirs = await w.signIn(m.email);
    const bystander = await w.member();
    const others = await w.signIn(bystander.email);

    const result = await removeMember(w.db, officer, { memberId: m.id });
    expect(result.ok, JSON.stringify(result)).toBe(true);

    expect(await w.actorFor(theirs)).toBeNull();
    expect(await w.actorFor(others)).toEqual({ memberId: bystander.id });
  });

  it("Confirm setting a new password from a reset link stops every session at once, and signing in with it works", async () => {
    const w = await world();
    const m = await w.member();
    const signedIn = await w.signIn(m.email);
    const nobody: Browser = new Map();
    expect(
      (await w.post(nobody, "/request-password-reset", { email: m.email }))
        .status,
    ).toBe(200);
    const [queued] = await w.db.select().from(outbox);
    const { url } = queued.payload as { url: string };
    const token = new URL(url).pathname.split("/").pop();

    const set = await w.post(nobody, "/reset-password", {
      newPassword: NEW_PASSWORD,
      token,
    });
    expect(set.status).toBe(200);
    expect(await w.sessionsOf(m.accountId)).toHaveLength(0);

    expect(await w.actorFor(signedIn)).toBeNull();
    const again = await w.signIn(m.email, NEW_PASSWORD);
    expect(await w.actorFor(again)).toEqual({ memberId: m.id });
  });

  it("Confirm finishing two-step setup stops the member's other device at once and keeps the one that set it up signed in", async () => {
    const w = await world();
    await saveTwoStepSettings(w.db, {
      everyone: "optional",
      admins: "optional",
      app: true,
      email: false,
    });
    const m = await w.member();
    const here = await w.signIn(m.email);
    const other = await w.signIn(m.email);
    expect(await w.actorFor(other)).toEqual({ memberId: m.id });

    const started = await w.post(here, "/two-step/setup", {
      password: PASSWORD,
    });
    expect(started.status).toBe(200);
    const { totpURI } = (await started.json()) as { totpURI: string };
    const key = new URL(totpURI).searchParams.get("secret")!;
    const finished = await w.post(here, "/two-factor/verify-totp", {
      code: totp(key),
    });
    expect(finished.status).toBe(200);
    expect(await w.sessionsOf(m.accountId)).toHaveLength(1);

    expect(await w.actorFor(other)).toBeNull();
    expect(await w.actorFor(here)).toEqual({ memberId: m.id });
  });

  it("Confirm cookies from a session that was signed out are refused when sent again", async () => {
    const w = await world();
    const m = await w.member();
    const browser = await w.signIn(m.email);
    const kept: Browser = new Map(browser);
    expect(await w.actorFor(kept)).toEqual({ memberId: m.id });

    expect((await w.post(browser, "/sign-out", {})).status).toBe(200);
    expect(await w.sessionsOf(m.accountId)).toHaveLength(0);

    expect(await w.actorFor(kept)).toBeNull();
  });
});

describe("An ended session and Better Auth's own endpoints", () => {
  for (const [provider, what] of [
    ["google", "Google sign-in"],
    ["google-calendar", "Google Calendar"],
  ] as const) {
    const body = { provider, callbackURL: "/settings/account" };
    /** Starts connecting as the app's connect button does, with these cookies. */
    const connect = (
      w: Awaited<ReturnType<typeof world>>,
      browser: Browser,
    ): Promise<Response> =>
      w.auth.api
        .linkSocialAccount({
          headers: new Headers({
            cookie: cookieHeader(browser),
            origin: ORIGIN,
          }),
          body,
          asResponse: true,
        })
        .catch((error: unknown) => {
          if (!isAPIError(error)) throw error;
          return new Response(null, { status: error.statusCode });
        });

    it(`Confirm a session that was signed out can't connect ${what}, and a live one can`, async () => {
      const w = await world();
      const m = await w.member();
      const browser = await w.signIn(m.email);
      const kept: Browser = new Map(browser);
      const live = await connect(w, new Map(kept));
      expect(live.status).toBe(200);
      expect(((await live.json()) as { url: string }).url).toContain(
        "test-members-client",
      );

      await w.post(browser, "/sign-out", {});

      const ended = await connect(w, kept);
      expect(ended.status).toBe(401);
    });

    it(`Confirm a device signed out by a password change can't connect ${what}, and the device that changed it can`, async () => {
      const w = await world();
      const m = await w.member();
      const here = await w.signIn(m.email);
      const other = await w.signIn(m.email);
      expect((await w.changePassword(here)).status).toBe(200);

      expect((await connect(w, other)).status).toBe(401);
      expect((await connect(w, here)).status).toBe(200);
    });
  }

  it("Confirm a session that was ended can't start two-step setup, and a live one can", async () => {
    const w = await world();
    await saveTwoStepSettings(w.db, {
      everyone: "optional",
      admins: "optional",
      app: true,
      email: false,
    });
    const m = await w.member();
    const here = await w.signIn(m.email);
    const other = await w.signIn(m.email);
    expect((await w.changePassword(here)).status).toBe(200);

    const ended = await w.post(other, "/two-step/setup", {
      password: NEW_PASSWORD,
    });
    expect(ended.status).toBe(401);
    const live = await w.post(here, "/two-step/setup", {
      password: NEW_PASSWORD,
    });
    expect(live.status).toBe(200);
  });

  it("Confirm the system admin's signed-out session can't turn two-step sign-in on, and a live one can", async () => {
    const w = await world();
    const { email, password } = await recoverSystemAdmin(w.db, {
      email: "sysadmin@example.test",
    });
    const asSystemAdmin = { [SYSTEM_LOGIN_HEADER]: SYSTEM_LOGIN };
    const browser = await w.signIn(email, password, asSystemAdmin);
    const kept: Browser = new Map(browser);
    await w.post(browser, "/sign-out", {});

    const ended = await w.post(kept, "/two-factor/enable", { password });
    expect(ended.status).toBe(401);

    const fresh = await w.signIn(email, password, asSystemAdmin);
    const live = await w.post(fresh, "/two-factor/enable", { password });
    expect(live.status).toBe(200);
  });
});

describe("A live session is not signed out", () => {
  it("Confirm a signed-in member is accepted, with no more database queries than before", async () => {
    const w = await world();
    const m = await w.member();
    const browser = await w.signIn(m.email);

    let queries = 0;
    const target = w.client as unknown as Record<string, unknown>;
    for (const method of ["query", "exec", "transaction"]) {
      const original = target[method] as (...a: unknown[]) => unknown;
      target[method] = (...args: unknown[]) => {
        queries++;
        return original.apply(w.client, args);
      };
    }

    expect(await w.actorFor(browser)).toEqual({ memberId: m.id });
    // The two-step rules, then the member. Checking that the session still
    // exists has to be part of one of them.
    expect(queries).toBe(2);
  });

  it("Confirm the device that changed the password stays signed in through its next requests", async () => {
    const w = await world();
    const m = await w.member();
    const here = await w.signIn(m.email);
    expect((await w.changePassword(here)).status).toBe(200);

    expect(await w.actorFor(here)).toEqual({ memberId: m.id });
    expect(await w.actorFor(here)).toEqual({ memberId: m.id });
  });

  it("Confirm a member whose session was renewed stays signed in, with the new cookies and the ones from before", async () => {
    const w = await world();
    const m = await w.member();
    const browser = await w.signIn(m.email);
    const before: Browser = new Map(browser);
    // A day of life left is due for renewal.
    const soon = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await w.db.update(sessions).set({ expiresAt: soon });

    const renewed = await w.auth.handler(
      new Request(`${ORIGIN}/api/auth/get-session?disableCookieCache=true`, {
        headers: { cookie: cookieHeader(browser), origin: ORIGIN },
      }),
    );
    expect(renewed.status).toBe(200);
    keepCookies(browser, renewed);
    const [row] = await w.sessionsOf(m.accountId);
    expect(row.expiresAt.getTime()).toBeGreaterThan(soon.getTime());

    expect(await w.actorFor(browser)).toEqual({ memberId: m.id });
    expect(await w.actorFor(before)).toEqual({ memberId: m.id });
  });
});
