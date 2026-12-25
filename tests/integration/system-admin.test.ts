import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import {
  accounts,
  systemAdmins,
  systemAdminSessions,
} from "@/server/db/schema.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { systemAdminVisit } from "@/server/system-admin.ts";
import { createSystemAuth } from "@/server/system-auth.ts";
import { createTestDb } from "../support/db.ts";

// The system admins' own login's rules, through both Better Auths' endpoints
// as the browser calls them.

const BASE = "http://localhost:3000";
let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let systemAuth: ReturnType<typeof createSystemAuth>;

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = BASE;
  t = await createTestDb();
  auth = createAuth(t.db);
  systemAuth = createSystemAuth(t.db);
});
afterAll(() => t.close());

let ip = 0;
function post(
  path: string,
  body: unknown,
  { cookie = "", system = false } = {},
) {
  return (system ? systemAuth : auth).handler(
    new Request(`${BASE}/api/${system ? "system-auth" : "auth"}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        // A new address each time, so Better Auth's per-address limits on
        // two-step requests don't slow the test.
        "x-forwarded-for": `203.0.113.${++ip}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
}

const cookiesFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");

/** RFC 6238's 6-digit code for a base32 key, `step` periods from now. */
function totp(base32: string, step = 0) {
  let bits = "";
  for (const c of base32.replace(/=+$/, "").toUpperCase()) {
    bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
      .indexOf(c)
      .toString(2)
      .padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

const visit = async (cookie: string) =>
  (await systemAdminVisit(new Headers({ cookie }), t.db, systemAuth)).status;

it("keeps the two logins apart, sets up two-step sign-in, then always asks for it", async () => {
  const { email, password } = await recoverSystemAdmin(t.db, {
    email: "sysadmin@example.test",
  });
  await createAccount(t.db, {
    email: "member@example.test",
    password: "a-member-password",
    name: "Sam Lee",
  });

  // Each login refuses the other's account, as a wrong password.
  for (const [body, system] of [
    [{ email, password }, false],
    [{ email: "member@example.test", password: "a-member-password" }, true],
  ] as const) {
    const res = await post("/sign-in/email", body, { system });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      code: "INVALID_EMAIL_OR_PASSWORD",
    });
  }

  // First sign-in: a session that reaches nothing until setup is done.
  const first = await post(
    "/sign-in/email",
    { email, password },
    { system: true },
  );
  expect(first.status).toBe(200);
  const setupCookie = cookiesFrom(first);
  expect(await visit(setupCookie)).toBe("setup");
  // Another device signed in with only the password, before setup finished.
  const other = cookiesFrom(
    await post("/sign-in/email", { email, password }, { system: true }),
  );

  const enabled = await post(
    "/two-factor/enable",
    { password },
    { cookie: setupCookie, system: true },
  );
  expect(enabled.status).toBe(200);
  const { totpURI, backupCodes } = (await enabled.json()) as {
    totpURI: string;
    backupCodes: string[];
  };
  expect(backupCodes).toHaveLength(10);
  const key = new URL(totpURI).searchParams.get("secret")!;

  // A session due to be renewed is renewed by a wrong code's request too, once
  // its cached copy is out of date. That isn't setup, so nobody is signed out.
  await t.db
    .update(systemAdminSessions)
    .set({ expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) });
  const wrong = await post(
    "/two-factor/verify-totp",
    { code: "000000" },
    {
      cookie: setupCookie
        .split("; ")
        .filter((c) => !c.includes("session_data"))
        .join("; "),
      system: true,
    },
  );
  expect(wrong.status).toBe(401);
  expect(cookiesFrom(wrong)).toContain("session_token");
  expect(await visit(other)).toBe("setup");
  const verified = await post(
    "/two-factor/verify-totp",
    { code: totp(key) },
    { cookie: setupCookie, system: true },
  );
  expect(verified.status).toBe(200);
  const ready = cookiesFrom(verified);
  expect(await visit(ready)).toBe("ready");
  // The password-only session on the other device ended with setup.
  expect(await visit(other)).toBe("signed-out");

  // Later sign-ins ask for a code; a backup code works once.
  const again = await post(
    "/sign-in/email",
    { email, password },
    { system: true },
  );
  expect(await again.json()).toMatchObject({ twoFactorRedirect: true });
  expect(await visit(cookiesFrom(again))).toBe("signed-out");
  const byBackup = await post(
    "/two-factor/verify-backup-code",
    { code: backupCodes[0] },
    { cookie: cookiesFrom(again), system: true },
  );
  expect(byBackup.status).toBe(200);
  expect(await visit(cookiesFrom(byBackup))).toBe("ready");

  const later = await post(
    "/sign-in/email",
    { email, password },
    { system: true },
  );
  const reused = await post(
    "/two-factor/verify-backup-code",
    { code: backupCodes[0] },
    { cookie: cookiesFrom(later), system: true },
  );
  expect(reused.status).toBe(401);
  expect(await reused.json()).toMatchObject({ code: "INVALID_BACKUP_CODE" });

  // No device is remembered, and two-step sign-in can't be turned off.
  const trusted = await post(
    "/two-factor/verify-totp",
    { code: totp(key, 1), trustDevice: true },
    { cookie: cookiesFrom(later), system: true },
  );
  expect(trusted.status).toBe(400);
  expect(
    (
      await post(
        "/two-factor/disable",
        { password },
        { cookie: ready, system: true },
      )
    ).status,
  ).toBe(404);
});

it("lets no member start Better Auth's two-step setup, and a member's session isn't a system admin's", async () => {
  const memberEmail = "only-a-member@example.test";
  await createAccount(t.db, {
    email: memberEmail,
    password: "a-member-password",
    name: "Jo Park",
  });
  const member = cookiesFrom(
    await post("/sign-in/email", {
      email: memberEmail,
      password: "a-member-password",
    }),
  );
  expect(await visit(member)).toBe("signed-out");
  const res = await post(
    "/two-factor/enable",
    { password: "a-member-password" },
    { cookie: member },
  );
  expect(res.status).toBe(404);
  const [account] = await t.db
    .select({ on: accounts.twoFactorEnabled })
    .from(accounts)
    .where(eq(accounts.email, memberEmail));
  expect(account.on).toBe(false);
});

it("stops the system admin's sessions at once after a reset", async () => {
  const { password, systemAdminId } = await recoverSystemAdmin(t.db, {
    reset: true,
  });
  const cookie = cookiesFrom(
    await post(
      "/sign-in/email",
      { email: "sysadmin@example.test", password },
      { system: true },
    ),
  );
  expect(await visit(cookie)).toBe("setup");
  await t.db
    .delete(systemAdminSessions)
    .where(eq(systemAdminSessions.userId, systemAdminId));
  expect(await visit(cookie)).toBe("signed-out");

  // The recovery command's own reset signs every browser out.
  const again = cookiesFrom(
    await post(
      "/sign-in/email",
      { email: "sysadmin@example.test", password },
      { system: true },
    ),
  );
  expect(await visit(again)).toBe("setup");
  await recoverSystemAdmin(t.db, { reset: true });
  expect(await visit(again)).toBe("signed-out");
});

it("never lets the system admin finish setup without an authenticator code", async () => {
  const { password } = await recoverSystemAdmin(t.db, { reset: true });
  const cookie = cookiesFrom(
    await post(
      "/sign-in/email",
      { email: "sysadmin@example.test", password },
      { system: true },
    ),
  );
  expect(await visit(cookie)).toBe("setup");
  // Emailed codes would turn two-step sign-in on with no code checked.
  const res = await post(
    "/two-factor/enable",
    { password, method: "otp" },
    { cookie, system: true },
  );
  expect(res.status).toBe(400);
  expect(await visit(cookie)).toBe("setup");
});

it("keeps a member and a system admin with the same email apart, each with their own password", async () => {
  const email = "both@example.test";
  await createAccount(t.db, {
    email,
    password: "the-member-password",
    name: "Ana Cruz",
  });
  const admin = await recoverSystemAdmin(t.db, {
    reset: true,
    email: "sysadmin@example.test",
  });
  await t.db
    .delete(systemAdmins)
    .where(eq(systemAdmins.id, admin.systemAdminId));
  const { password } = await recoverSystemAdmin(t.db, { email });
  // Each password works only at its own login, and the other is refused with
  // a wrong password's answer.
  for (const [pass, system, ok] of [
    ["the-member-password", false, true],
    [password, true, true],
    [password, false, false],
    ["the-member-password", true, false],
  ] as const) {
    const res = await post(
      "/sign-in/email",
      { email, password: pass },
      { system },
    );
    expect(res.status).toBe(ok ? 200 : 401);
    if (!ok) {
      expect(await res.json()).toMatchObject({
        code: "INVALID_EMAIL_OR_PASSWORD",
      });
    }
  }
  // Both sessions in one browser: each login reads only its own cookie.
  const member = cookiesFrom(
    await post("/sign-in/email", { email, password: "the-member-password" }),
  );
  const system = cookiesFrom(
    await post("/sign-in/email", { email, password }, { system: true }),
  );
  const both = `${member}; ${system}`;
  expect(await visit(both)).toBe("setup");
  const memberSession = await auth.api.getSession({
    headers: new Headers({ cookie: both }),
  });
  expect(memberSession?.user.email).toBe(email);
  const [account] = await t.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email));
  expect(memberSession?.user.id).toBe(account.id);
});
