import { addHours } from "date-fns";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { forcePasswordReset } from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  chapterSettings,
  members,
  outbox,
  sessions,
  signInMethods,
  verifications,
} from "@/server/db/schema.ts";
import {
  forgetResetLinks,
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "@/server/email/password-reset.ts";
import type { Email } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// What happens between ending the old links and saving a new password.
const { meanwhile } = vi.hoisted(() => ({
  meanwhile: vi.fn(async () => {}),
}));
vi.mock("@/server/email/password-changed.ts", async (original) => {
  const real =
    await original<typeof import("@/server/email/password-changed.ts")>();
  return {
    ...real,
    tellOfNewPassword: async (
      ...args: Parameters<typeof real.tellOfNewPassword>
    ) => {
      await real.tellOfNewPassword(...args);
      await meanwhile();
    },
  };
});

// The email after an officer resets a member's password. The member didn't ask
// and can't sign in until they use its link, so it says what happened, and its
// link has to work whenever the email gets there.

const BASE = "http://localhost:3000";
const FIRST = "the-first-password";
const SECOND = "the-second-password";

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let ip = 0;
let officer: { id: string; accountId: string };
let member: { id: string; accountId: string };

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  clearSwitchCache();
  t = await createTestDb();
  await t.db.insert(chapterSettings).values({ name: "name", value: "APO" });
  auth = createAuth(t.db);
  officer = await person("alex@example.test", "Alex", "Kim");
  await t.db.insert(admins).values({ memberId: officer.id });
  member = await person("jordan@example.test", "Jordan", "Lee");
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  meanwhile.mockReset();
  clearSwitchCache();
  await t.close();
});

async function person(email: string, firstName: string, lastName: string) {
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: FIRST,
    name: `${firstName} ${lastName}`,
  });
  const [row] = await t.db
    .insert(members)
    .values({ firstName, lastName, email, accountId })
    .returning({ id: members.id });
  return { id: row!.id, accountId };
}

const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": `203.0.113.${++ip % 250}`,
      },
      body: JSON.stringify(body),
    }),
  );
const setPassword = (token: string) =>
  post("/reset-password", { token, newPassword: SECOND });
const signInFirst = () =>
  post("/sign-in/email", { email: "jordan@example.test", password: FIRST });
const askAgain = async () => {
  const asked = await post("/request-password-reset", {
    email: "jordan@example.test",
    redirectTo: "/reset-password",
  });
  expect(asked.status).toBe(200);
};
const reset = async () =>
  expect(
    await forcePasswordReset(
      t.db,
      { memberId: officer.id },
      { memberId: member.id },
    ),
  ).toMatchObject({ ok: true });

const queued = async () =>
  (await t.db.select().from(outbox).where(eq(outbox.kind, RESET_EMAIL_KIND)))
    .map((row) => row.payload as Record<string, string>)
    .filter((payload) => payload.url || payload.byMemberId);

/** Sends every reset email still queued, and answers what went. */
async function deliver(refuse?: Error) {
  const sent: Email[] = [];
  const handler = sendPasswordResetEmail(async ({ emails }) => {
    sent.push(...emails);
    if (refuse) throw refuse;
  });
  for (const payload of await queued()) {
    await handler({ db: t.db, payload, step: (_, fn) => fn() }).catch(
      (error: unknown) => {
        if (error !== refuse) throw error;
      },
    );
  }
  return sent;
}
const linkIn = (email: Email | undefined) =>
  new URL(/https?:\S+/.exec(email!.text)![0]);
const tokenOf = (link: URL) => link.pathname.split("/").pop()!;

it("says who reset it, by the name they have when it goes, and its 24 hours start then", async () => {
  await reset();
  // Nothing that opens the account waits in the queue.
  expect(await queued()).toEqual([
    {
      requestId: expect.any(String),
      accountId: member.accountId,
      byMemberId: officer.id,
      googleEnded: false,
    },
  ]);
  expect(await t.db.select().from(verifications)).toEqual([]);

  await t.db
    .update(members)
    .set({ preferredFirstName: "Lex" })
    .where(eq(members.id, officer.id));
  const late = addHours(new Date(), 30);
  pinClock(late);
  const [email, ...more] = await deliver();
  expect(more).toEqual([]);
  const link = linkIn(email);
  expect(email).toMatchObject({
    to: { address: "jordan@example.test" },
    subject: "Your APO App password was reset",
    text: `Hi Jordan,\n\nLex Kim reset your APO App password, so your old one no longer works. Set a new one here:\n${link}\n\nIt works for 24 hours.\n`,
    footer: "This email is about your APO App account, so it always comes.",
  });
  expect(await t.db.select().from(verifications)).toMatchObject([
    {
      identifier: `reset-password:${tokenOf(link)}`,
      value: member.accountId,
      expiresAt: addHours(late, 24),
    },
  ]);
  expect(await queued()).toEqual([]);
});

it("opens the page to set a new password, which ends every other link", async () => {
  await reset();
  const first = linkIn((await deliver())[0]);
  await askAgain();
  const [again] = await deliver();
  // Asked for or not, their old password doesn't work until they use a link.
  expect(again!.text).toContain("Alex Kim reset your APO App password");
  const second = linkIn(again);
  expect(tokenOf(second)).not.toBe(tokenOf(first));

  const opened = await auth.handler(new Request(first));
  expect(opened.headers.get("location")).toBe(
    `${BASE}/reset-password?reset=officer&token=${tokenOf(first)}`,
  );
  expect((await setPassword(tokenOf(second))).status).toBe(200);
  expect((await setPassword(tokenOf(first))).status).toBe(400);
  const used = await auth.handler(new Request(first));
  expect(used.headers.get("location")).toBe(
    `${BASE}/reset-password?reset=officer&error=INVALID_TOKEN`,
  );
  const signedIn = await post("/sign-in/email", {
    email: "jordan@example.test",
    password: SECOND,
  });
  expect(signedIn.status).toBe(200);
});

it("ends every link sent before the reset, an earlier reset's too", async () => {
  await askAgain();
  const [asked] = await deliver();
  await reset();
  const [first] = await deliver();
  await reset();
  const [second] = await deliver();
  for (const old of [asked, first]) {
    expect((await setPassword(tokenOf(linkIn(old)))).status).toBe(400);
  }
  expect((await setPassword(tokenOf(linkIn(second)))).status).toBe(200);
});

it("leaves no link working when it goes while a new password is being saved", async () => {
  await reset();
  await askAgain();
  const asked = (await queued()).find((payload) => payload.url)!;
  const sent: Email[] = [];
  meanwhile.mockImplementationOnce(async () => {
    sent.push(...(await deliver()));
  });
  expect((await setPassword(tokenOf(new URL(asked.url!)))).status).toBe(200);
  expect(sent.length).toBeGreaterThan(0);
  for (const email of sent) {
    expect((await setPassword(tokenOf(linkIn(email)))).status).toBe(400);
  }
});

it("isn't sent once they have set a new password", async () => {
  await reset();
  await askAgain();
  const asked = (await queued()).find((payload) => payload.url)!;
  expect((await setPassword(tokenOf(new URL(asked.url!)))).status).toBe(200);
  const sent = await deliver();
  expect(sent.map((email) => email.subject)).not.toContain(
    "Your APO App password was reset",
  );
  expect(await queued()).toEqual([]);
});

it("never makes a link work again that went to an address they've changed since", async () => {
  await reset();
  // Gmail's answer was lost, so it may have arrived.
  const [lost] = await deliver(new Error("No answer."));
  await t.db
    .update(accounts)
    .set({ email: "moved@example.test" })
    .where(eq(accounts.id, member.accountId));
  await forgetResetLinks(t.db, member.accountId);

  const [email] = await deliver();
  expect(email!.to.address).toBe("moved@example.test");
  expect((await setPassword(tokenOf(linkIn(lost)))).status).toBe(400);
  expect((await setPassword(tokenOf(linkIn(email)))).status).toBe(200);
});

const connect = (providerId: "google" | "google-calendar") =>
  t.db.insert(signInMethods).values({
    id: `${providerId}-jordan`,
    accountId: `${providerId}-jordan`,
    providerId,
    userId: member.accountId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
const methods = async () =>
  (
    await t.db
      .select()
      .from(signInMethods)
      .where(eq(signInMethods.userId, member.accountId))
  )
    .map((m) => m.providerId)
    .sort();
const forgetPassword = () =>
  t.db.delete(signInMethods).where(eq(signInMethods.userId, member.accountId));
const signIn = () =>
  post("/sign-in/email", { email: "jordan@example.test", password: SECOND });
const sessionsOfMember = () =>
  t.db.select().from(sessions).where(eq(sessions.userId, member.accountId));

it("says Google sign-in was disconnected too, last, to someone who had it beside a password", async () => {
  await connect("google");
  await reset();
  const [email] = await deliver();
  expect(email).toMatchObject({
    subject: "Your APO App password was reset",
    text: `Hi Jordan,\n\nAlex Kim reset your APO App password, so your old one no longer works. Set a new one here:\n${linkIn(email)}\n\nIt works for 24 hours.\n\nGoogle sign-in was disconnected too. You can connect it again afterwards, in Settings, under Account.\n`,
  });
  expect(await methods()).toEqual(["credential"]);
});

it("resets someone with Google only: signed out, Google disconnected, and the link sets their first password", async () => {
  expect((await signInFirst()).status).toBe(200);
  await forgetPassword();
  await connect("google");
  await connect("google-calendar");

  await reset();

  expect(await methods()).toEqual(["google-calendar"]);
  expect(await sessionsOfMember()).toEqual([]);
  const [email, ...more] = await deliver();
  expect(more).toEqual([]);
  const link = linkIn(email);
  expect(email).toMatchObject({
    to: { address: "jordan@example.test" },
    subject: "Set a password for APO App",
    text: `Hi Jordan,\n\nAlex Kim reset how you sign in to APO App. Google sign-in was disconnected, so set a password to sign in with:\n${link}\n\nIt works for 24 hours. You can connect Google again afterwards, in Settings, under Account.\n`,
  });
  expect(email!.action).toEqual({ label: "Set a password", url: String(link) });
  expect((await setPassword(tokenOf(link))).status).toBe(200);
  expect((await signIn()).status).toBe(200);
});

it("resets someone with Google only again while the first reset waits, and only the newer link sets a password", async () => {
  await forgetPassword();
  await connect("google");
  await reset();
  const [first] = await deliver();

  await reset();

  const [second, ...more] = await deliver();
  expect(more).toEqual([]);
  const link = linkIn(second);
  expect(second).toMatchObject({
    to: { address: "jordan@example.test" },
    subject: "Set a password for APO App",
    text: `Hi Jordan,\n\nAlex Kim reset how you sign in to APO App. Google sign-in was disconnected, so set a password to sign in with:\n${link}\n\nIt works for 24 hours. You can connect Google again afterwards, in Settings, under Account.\n`,
  });
  expect((await setPassword(tokenOf(linkIn(first)))).status).toBe(400);
  expect((await setPassword(tokenOf(link))).status).toBe(200);
  expect((await signIn()).status).toBe(200);
});

it("refuses someone with neither a password nor Google, and changes nothing", async () => {
  expect((await signInFirst()).status).toBe(200);
  await forgetPassword();

  expect(
    await forcePasswordReset(
      t.db,
      { memberId: officer.id },
      { memberId: member.id },
    ),
  ).toMatchObject({ ok: false, error: "invalid-input" });

  expect(await queued()).toEqual([]);
  expect(await sessionsOfMember()).toHaveLength(1);
  const [account] = await t.db
    .select({ forced: accounts.passwordResetForcedAt })
    .from(accounts)
    .where(eq(accounts.id, member.accountId));
  expect(account!.forced).toBeNull();
});

it("says an officer did it once that officer's account is deleted", async () => {
  await reset();
  await t.db
    .update(members)
    .set({ deletedAt: new Date(), removedAt: new Date() })
    .where(eq(members.id, officer.id));
  const [email] = await deliver();
  expect(email!.text).toContain("An officer reset your APO App password");
});
