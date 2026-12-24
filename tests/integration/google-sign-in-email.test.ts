import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { disconnectGoogleSignIn } from "@/server/actions/google-sign-in.ts";
import { createAuth } from "@/server/auth.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  auditLog,
  chapterSettings,
  members,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import {
  GOOGLE_SIGN_IN_KIND,
  sendGoogleSignInEmail,
} from "@/server/email/google-sign-in.ts";
import type { Email } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";
import {
  comeBack,
  cookiesFrom,
  fakeGoogle,
  startConnecting,
} from "./google-sign-in-helpers.ts";

// Connecting and disconnecting Google sign-in: each is noted in the audit log
// and emailed to the member.

const BASE = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password";
const EMAIL = "jordan@example.test";
// 4:12 PM in Los Angeles.
const AT = new Date("2027-03-18T23:12:00Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let member: { memberId: string; accountId: string; cookie: string };

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "members-client-id");
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "members-client-secret");
  clearSwitchCache();
  t = await createTestDb();
  await t.db.insert(chapterSettings).values([
    { name: "name", value: "APO" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  auth = createAuth(t.db);
  const { id: accountId } = await createAccount(t.db, {
    email: EMAIL,
    password: PASSWORD,
    name: "Jordan Lee",
  });
  const [row] = await t.db
    .insert(members)
    .values({ firstName: "Jordan", lastName: "Lee", email: EMAIL, accountId })
    .returning({ id: members.id });
  const signedIn = await auth.handler(
    new Request(`${BASE}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    }),
  );
  expect(signedIn.status).toBe(200);
  member = { memberId: row!.id, accountId, cookie: cookiesFrom(signedIn) };
  fakeGoogle({ sub: "jordans-google", email: EMAIL });
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearSwitchCache();
  await t.close();
});

const connect = async () =>
  comeBack(auth, await startConnecting(auth, member.cookie), member.cookie);
const disconnect = async () =>
  expect(
    await disconnectGoogleSignIn(t.db, { memberId: member.memberId }, {}),
  ).toMatchObject({ ok: true });

const connections = () =>
  t.db
    .select()
    .from(signInMethods)
    .where(eq(signInMethods.providerId, "google"));
const audited = async () =>
  (
    await t.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, "google-sign-in.%"))
  ).map((a) => [a.actorMemberId, a.summary]);
const queued = () =>
  t.db.select().from(outbox).where(eq(outbox.kind, GOOGLE_SIGN_IN_KIND));

async function deliver() {
  const sent: Email[] = [];
  const { failed } = await processOutbox(t.db, {
    [GOOGLE_SIGN_IN_KIND]: sendGoogleSignInEmail(async ({ emails }) => {
      sent.push(...emails);
    }),
  });
  expect(failed).toBeFalsy();
  return sent;
}

const text = (what: string) =>
  `Hi Jordan,\n\n${what}\n${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n`;

it("notes a connection in the audit log once, and emails the address the account had then", async () => {
  pinClock(AT);
  const back = await connect();
  expect(back.headers.get("location")).toBe("/settings/account?connected=1");
  expect(await connections()).toHaveLength(1);
  expect(await audited()).toEqual([
    [member.memberId, "Connected Google sign-in"],
  ]);
  expect(await queued()).toHaveLength(1);

  await t.db
    .update(accounts)
    .set({ email: "moved@example.test" })
    .where(eq(accounts.id, member.accountId));
  const sent = await deliver();

  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: { name: "Jordan Lee", address: EMAIL },
    subject: "Google was connected to your APO App account",
    text: text(
      "Google sign-in was connected to your APO App account on Thu, Mar 18 at 4:12 PM. You can sign in with Google now, as well as with your password. If that wasn't you, reset your password now, which disconnects Google too:",
    ),
    footer: "This email is about your APO App account, so it always comes.",
  });
  expect(sent[0]!.html).toContain(`href="${BASE}/forgot-password"`);
  expect(sent[0]!.html).toContain(">Reset your password</a>");
});

it("emails once when the member disconnects it, and not again with nothing connected", async () => {
  await connect();
  await deliver();
  pinClock(AT);
  await disconnect();
  await disconnect();

  expect(await audited()).toEqual([
    [member.memberId, "Connected Google sign-in"],
    [member.memberId, "Disconnected Google sign-in"],
  ]);
  const sent = await deliver();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: { name: "Jordan Lee", address: EMAIL },
    subject: "Google was disconnected from your APO App account",
    text: text(
      "Google sign-in was disconnected from your APO App account on Thu, Mar 18 at 4:12 PM. You sign in with your email and password now. If that wasn't you, reset your password now:",
    ),
  });
});

it("connects nothing when the email can't be queued", async () => {
  await t.client.query(
    `create function refuse() returns trigger as $$ begin
       if new.kind = '${GOOGLE_SIGN_IN_KIND}' then raise exception 'full'; end if;
       return new;
     end $$ language plpgsql`,
  );
  await t.client.query(
    "create trigger refuse before insert on outbox for each row execute function refuse()",
  );
  vi.spyOn(console, "error").mockImplementation(() => {});

  const back = await connect();

  expect(back.status).toBe(500);
  expect(await connections()).toHaveLength(0);
  expect(await audited()).toEqual([]);
});
