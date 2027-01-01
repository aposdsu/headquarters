import { readFileSync } from "node:fs";
import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import {
  deleteAccount,
  forcePasswordReset,
  removeMember,
} from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  chapterSettings,
  members,
  outbox,
  signInMethods,
  verifications,
} from "@/server/db/schema.ts";
import {
  PASSWORD_CHANGED_KIND,
  queuePasswordChangedEmail,
  sendPasswordChangedEmail,
} from "@/server/email/password-changed.ts";
import {
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "@/server/email/password-reset.ts";
import type { Email } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { createTestDb } from "../support/db.ts";

// The email saying a password was changed, or set for an account that had
// none: which steps send which, where it goes, and that no password changes
// without it.

const BASE = "http://localhost:3000";
const FIRST = "the-first-password";
const SECOND = "the-second-password";
// 4:12 PM in Los Angeles.
const AT = new Date("2027-03-18T23:12:00Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let ip = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  clearSwitchCache();
  t = await createTestDb();
  await t.db.insert(chapterSettings).values([
    { name: "name", value: "APO" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  auth = createAuth(t.db);
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearSwitchCache();
  await t.close();
});

const post = (path: string, body: unknown, cookie = "") =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": `203.0.113.${++ip % 250}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

async function person(email: string, firstName = "Jordan") {
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: FIRST,
    name: `${firstName} Lee`,
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee", email, accountId })
    .returning({ id: members.id });
  const signedIn = await post("/sign-in/email", { email, password: FIRST });
  expect(signedIn.status).toBe(200);
  return {
    id: member!.id,
    accountId,
    email,
    cookie: cookiesOf(signedIn),
    actor: { memberId: member!.id },
  };
}
type Person = Awaited<ReturnType<typeof person>>;

/** As if they had only ever signed in with Google. */
const forgetPassword = (p: Person) =>
  t.db
    .delete(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, p.accountId),
        eq(signInMethods.providerId, "credential"),
      ),
    );

const connectGoogle = (p: Person) =>
  t.db.insert(signInMethods).values({
    id: `google-${p.accountId}`,
    accountId: `google-${p.accountId}`,
    providerId: "google",
    userId: p.accountId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
const googleConnections = () =>
  t.db
    .select()
    .from(signInMethods)
    .where(eq(signInMethods.providerId, "google"));

const change = (p: Person, currentPassword = FIRST, newPassword = SECOND) =>
  post(
    "/change-password",
    { currentPassword, newPassword, revokeOtherSessions: true },
    p.cookie,
  );
const signsIn = async (email: string, password: string) =>
  (await post("/sign-in/email", { email, password })).status === 200;

const rows = async (kind = PASSWORD_CHANGED_KIND) =>
  (await t.db.select().from(outbox).where(eq(outbox.kind, kind))).map((r) => ({
    ...r,
    payload: r.payload as Record<string, unknown>,
  }));

/** Asks for a reset link, or takes the one an officer sent, and uses it. */
async function useLink(newPassword = SECOND) {
  const [mail] = (await rows(RESET_EMAIL_KIND)).slice(-1);
  let url = String(mail!.payload.url);
  if (mail!.payload.byMemberId) {
    // An officer's link is made as its email goes.
    await sendPasswordResetEmail(async ({ emails }) => {
      url = /https?:\S+/.exec(emails[0]!.text)![0];
    })({ db: t.db, payload: mail!.payload, step: (_, fn) => fn() });
  }
  const token = new URL(url).pathname.split("/").pop();
  return post("/reset-password", { token, newPassword });
}
const askForLink = (email: string) =>
  post("/request-password-reset", { email, redirectTo: "/reset-password" });

/** Carries the emails out, and answers what was sent. */
async function deliver() {
  const sent: (Email & { jobKey: string })[] = [];
  const { failed } = await processOutbox(t.db, {
    [PASSWORD_CHANGED_KIND]: sendPasswordChangedEmail(
      async ({ jobKey, emails }) => {
        sent.push(...emails.map((e) => ({ ...e, jobKey })));
      },
    ),
    [RESET_EMAIL_KIND]: async () => {},
  });
  return { sent, failed };
}

it("says a password changed in Settings was changed, when, and where to reset it", async () => {
  const p = await person("jordan@example.test");
  await connectGoogle(p);
  pinClock(AT);
  expect((await change(p)).status).toBe(200);
  // Changing it in Settings leaves Google connected.
  expect(await googleConnections()).toHaveLength(1);

  // It arrives a day later, once they've moved to another address.
  pinClock(new Date(AT.getTime() + 24 * 60 * 60 * 1000));
  await t.db
    .update(accounts)
    .set({ email: "moved@example.test" })
    .where(eq(accounts.id, p.accountId));
  const { sent } = await deliver();

  expect(sent).toHaveLength(1);
  const [email] = sent;
  expect(email).toMatchObject({
    kind: PASSWORD_CHANGED_KIND,
    to: { name: "Jordan Lee", address: "jordan@example.test" },
    subject: "Your APO App password was changed",
    text: `Hi Jordan,\n\nYour password was changed on Thu, Mar 18 at 4:12 PM. If that wasn't you, reset it now:\n${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n`,
    footer: "This email is about your APO App account, so it always comes.",
  });
  expect(email!.action).toEqual({
    label: "Reset your password",
    url: `${BASE}/forgot-password`,
  });
  expect(email!.after).toMatch(
    /^<p>If the email with the link doesn(?:'|&#39;|&apos;)t come, talk to an officer\.<\/p>$/,
  );
  // Nothing in it, or kept for it, opens the account.
  const kept = JSON.stringify([sent, await rows()]);
  for (const secret of [FIRST, SECOND, "token"])
    expect(kept).not.toContain(secret);
  expect((await deliver()).sent).toEqual([]);
});

it.each(["changed", "set for the first time"])(
  "a password %s in Settings ends a link asked for before it, and a refused change doesn't",
  async (how) => {
    const p = await person("jordan@example.test");
    const first = how !== "changed";
    if (first) await forgetPassword(p);
    await askForLink(p.email);
    const save = (newPassword: string) =>
      first
        ? auth.api
            .setPassword({
              headers: new Headers({ cookie: p.cookie }),
              body: { newPassword },
            })
            .then(
              () => 200,
              () => 400,
            )
        : change(p, FIRST, newPassword).then((res) => res.status);
    expect(await save("short")).toBe(400);
    const links = () =>
      t.db.$count(
        verifications,
        and(
          eq(verifications.value, p.accountId),
          like(verifications.identifier, "reset-password:%"),
        ),
      );
    expect(await links()).toBe(1);

    expect(await save(SECOND)).toBe(200);
    expect((await useLink("the-third-password")).status).toBe(400);
    expect(await signsIn(p.email, SECOND)).toBe(true);
  },
);

it("sends nothing when the change is refused", async () => {
  const p = await person("jordan@example.test");
  expect((await change(p, "not-my-password")).status).toBe(400);
  expect((await change(p, FIRST, "short")).status).toBe(400);
  expect(await rows()).toEqual([]);
});

it("sends one email for a password set from a link they asked for", async () => {
  const p = await person("jordan@example.test");
  await askForLink(p.email);
  expect(await rows()).toEqual([]);
  expect(
    (await post("/reset-password", { token: "x", newPassword: SECOND })).status,
  ).toBe(400);
  expect(await rows()).toEqual([]);

  expect((await useLink()).status).toBe(200);
  const { sent } = await deliver();
  expect(sent.map((e) => [e.to.address, e.subject])).toEqual([
    [p.email, "Your APO App password was changed"],
  ]);
  expect(await signsIn(p.email, SECOND)).toBe(true);
});

it("sends it when the link's token comes in the address, too", async () => {
  const p = await person("jordan@example.test");
  await askForLink(p.email);
  const [mail] = await rows(RESET_EMAIL_KIND);
  const token = new URL(String(mail!.payload.url)).pathname.split("/").pop();
  const set = await post(`/reset-password?token=${token}`, {
    newPassword: SECOND,
  });
  expect(set.status).toBe(200);
  expect((await deliver()).sent.map((e) => e.to.address)).toEqual([p.email]);
  expect(await signsIn(p.email, SECOND)).toBe(true);
});

it("sends it once the member uses the link an officer's reset sent, not before", async () => {
  const officer = await person("officer@example.test", "Alex");
  await t.db.insert(admins).values({ memberId: officer.id });
  const p = await person("jordan@example.test");
  expect(
    await forcePasswordReset(t.db, officer.actor, { memberId: p.id }),
  ).toMatchObject({ ok: true });
  expect(await rows()).toEqual([]);

  expect((await useLink()).status).toBe(200);
  expect((await deliver()).sent.map((e) => e.to.address)).toEqual([p.email]);
});

it.each(["in Settings", "from a link"])(
  "says a first password was set, when a member who had none sets one %s, and that later ones changed",
  async (where) => {
    const p = await person("jordan@example.test");
    await forgetPassword(p);
    pinClock(AT);
    if (where === "in Settings") {
      await connectGoogle(p);
      expect(
        await auth.api.setPassword({
          headers: new Headers({ cookie: p.cookie }),
          body: { newPassword: FIRST },
        }),
      ).toMatchObject({ status: true });
    } else {
      await askForLink(p.email);
      expect((await useLink(FIRST)).status).toBe(200);
    }
    const { sent } = await deliver();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: { address: p.email },
      subject: "A password was set for your APO App account",
      text: `Hi Jordan,\n\nA password was set for your APO App account on Thu, Mar 18 at 4:12 PM. You can sign in with it and your email. If that wasn't you, reset it now:\n${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n`,
    });

    unpinClock();
    const signedIn = await post("/sign-in/email", {
      email: p.email,
      password: FIRST,
    });
    expect((await change({ ...p, cookie: cookiesOf(signedIn) })).status).toBe(
      200,
    );
    expect((await deliver()).sent.map((e) => e.subject)).toEqual([
      "Your APO App password was changed",
    ]);
  },
);

it.each([
  [
    "changed",
    "Your APO App password was changed",
    "Your password was changed on Thu, Mar 18 at 4:12 PM, and Google sign-in was disconnected.",
  ],
  [
    "set for the first time",
    "A password was set for your APO App account",
    "A password was set for your APO App account on Thu, Mar 18 at 4:12 PM, and Google sign-in was disconnected. You can sign in with the password and your email.",
  ],
])(
  "says Google was disconnected too in the one email, for a password %s from a link",
  async (how, subject, happened) => {
    const p = await person("jordan@example.test");
    if (how !== "changed") await forgetPassword(p);
    await connectGoogle(p);
    await askForLink(p.email);
    pinClock(AT);

    expect((await useLink()).status).toBe(200);

    expect(await googleConnections()).toEqual([]);
    expect(await rows("google-sign-in-email")).toEqual([]);
    const { sent } = await deliver();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      subject,
      text: `Hi Jordan,\n\n${happened} If that wasn't you, reset it now:\n${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n\nYou can connect Google again in Settings, under Account.\n`,
    });
    expect(sent[0]!.after).toMatch(
      /<p>You can connect Google again in Settings, under Account\.<\/p>$/,
    );
  },
);

it("sends nothing for an account made with its password, or by the recovery command", async () => {
  await person("jordan@example.test");
  await recoverSystemAdmin(t.db, { email: "system@example.test" });
  await recoverSystemAdmin(t.db, { reset: true });
  expect(await rows()).toEqual([]);
});

it("tells an account with no member to run the recovery command", async () => {
  const email = "system@example.test";
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: "a-long-made-up-password",
    name: "System admin",
  });
  pinClock(AT);
  await queuePasswordChangedEmail(
    t.db,
    { id: accountId, email },
    { first: false, googleEnded: false, calendarEnded: false },
  );
  const { sent } = await deliver();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.to).toEqual({ address: email });
  // Forgot password doesn't work for it, and officers can't help.
  const recover =
    "If that wasn't you, run the recovery command. It sets a new password and signs out every device. APO App's README says how, under Recovering the system admin login.";
  expect(sent[0]!.text).toBe(
    `Hi,\n\nYour password was changed on Thu, Mar 18 at 4:12 PM. ${recover}\n`,
  );
  expect(sent[0]!.html).toBe(
    `<p>Hi,</p>\n<p>Your password was changed on Thu, Mar 18 at 4:12 PM. ${recover}</p>`,
  );
  expect(readFileSync("README.md", "utf8")).toContain(
    "### Recovering the system admin login\n",
  );
});

it("changes no password when the email can't be queued", async () => {
  const p = await person("jordan@example.test");
  await askForLink(p.email);
  await t.client.query(
    `create function refuse() returns trigger as $$ begin
       if new.kind = '${PASSWORD_CHANGED_KIND}' then raise exception 'full'; end if;
       return new;
     end $$ language plpgsql`,
  );
  await t.client.query(
    "create trigger refuse before insert on outbox for each row execute function refuse()",
  );
  vi.spyOn(console, "error").mockImplementation(() => {});

  expect((await change(p)).status).toBe(500);
  expect(await signsIn(p.email, FIRST)).toBe(true);
  expect(await signsIn(p.email, SECOND)).toBe(false);

  expect((await useLink()).status).toBe(500);
  expect(await signsIn(p.email, FIRST)).toBe(true);
  expect(await signsIn(p.email, SECOND)).toBe(false);
});

it("keeps no address of someone whose account was deleted", async () => {
  const officer = await person("officer@example.test", "Alex");
  await t.db.insert(admins).values({ memberId: officer.id });
  const p = await person("jordan@example.test");
  await change(p);
  expect(await rows()).toHaveLength(1);
  await removeMember(t.db, officer.actor, { memberId: p.id });
  expect(
    await deleteAccount(t.db, officer.actor, { memberId: p.id }),
  ).toMatchObject({ ok: true });

  expect(JSON.stringify(await t.db.select().from(outbox))).not.toContain(
    p.email,
  );
  expect((await deliver()).sent).toEqual([]);
});
