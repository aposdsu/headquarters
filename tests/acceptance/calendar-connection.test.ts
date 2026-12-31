// Connecting a member's own Google Calendar, the server side, through Better
// Auth's endpoints as the browser calls them: the email and audit entry each
// connection makes, and a new password from a reset link ending the
// connection, with the Password changed email saying so. The screens are in
// calendar-connection.spec.ts.
import { and, eq, like, or, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { forcePasswordReset } from "@/server/actions/members.ts";
import { createAuth } from "@/server/auth.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  auditLog,
  chapterSettings,
  hiddenGoogleCalendars,
  notBusyGoogleCalendars,
  memberEventCopies,
  members,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import { PASSWORD_CHANGED_KIND } from "@/server/email/password-changed.ts";
import {
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "@/server/email/password-reset.ts";
import type { Email } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
} from "@/server/google/member-calendar.ts";
import {
  ADDING_SCOPE,
  addingSwitchedOn,
} from "@/server/google/member-copies.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import type { Database } from "@/server/db/index.ts";
import { createTestDb } from "../support/db.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";
import {
  comeBack,
  cookiesFrom,
} from "../integration/google-sign-in-helpers.ts";

// What HQ's own jobs would have handed Gmail, instead of sending it.
const mail = vi.hoisted(() => ({ sent: [] as Email[] }));
vi.mock("@/server/email/send.ts", async (original) => ({
  ...(await original<typeof import("@/server/email/send.ts")>()),
  sendEmails: async ({ emails }: { emails: Email[] }) => {
    mail.sent.push(...emails);
  },
}));

const BASE = "http://localhost:3000";
const PAGE = "/settings/google-calendar";
const PASSWORD = "a-long-made-up-password";
const NEW_PASSWORD = "another-long-made-up-password";
const EMAIL = "jordan@example.test";
/** The Google account the calendar is connected with, not the sign-in address. */
const GOOGLE_ACCOUNT = "alex.kim@gmail.com";
const CALENDAR_EMAIL = "google-calendar-email";
// 4:12 PM in Los Angeles.
const AT = new Date("2027-03-18T23:12:00Z");

let t: { db: Database; close: () => Promise<void> };
let auth: ReturnType<typeof createAuth>;
let member: { id: string; accountId: string; cookie: string };
let ip = 0;

async function setUp(open: () => Promise<typeof t>) {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "members-client-id");
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "members-client-secret");
  clearSwitchCache();
  mail.sent.length = 0;
  t = await open();
  await t.db.insert(chapterSettings).values([
    { name: "name", value: "APO" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  auth = createAuth(t.db);
  member = await person(EMAIL, "Jordan");
  google();
}
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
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
        // A new address each time, so no limit on tries answers instead.
        "x-forwarded-for": `203.0.113.${++ip % 250}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );

async function person(email: string, firstName: string) {
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: PASSWORD,
    name: `${firstName} Lee`,
  });
  const [row] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee", email, accountId })
    .returning({ id: members.id });
  const signedIn = await post("/sign-in/email", { email, password: PASSWORD });
  expect(signedIn.status).toBe(200);
  return { id: row!.id, accountId, cookie: cookiesFrom(signedIn) };
}

/** Google's side of connecting a calendar: the account's main calendar is GOOGLE_ACCOUNT. */
function google() {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://oauth2.googleapis.com/token"))
      return Response.json({
        access_token: "made-up-access",
        refresh_token: "made-up-refresh",
        token_type: "Bearer",
        expires_in: 3600,
        scope: [...CALENDAR_SCOPES, ADDING_SCOPE].join(" "),
      });
    if (url.includes("/calendarList"))
      return Response.json({
        items: [{ id: GOOGLE_ACCOUNT, summary: GOOGLE_ACCOUNT, primary: true }],
      });
    throw new Error(`Nothing answers ${url}`);
  });
}

/** Sends the member to Google from Settings > Google Calendar, as its Connect button does. */
async function leaveForGoogle(cookie = member.cookie) {
  const adding = await addingSwitchedOn(t.db);
  const started = await auth.api.linkSocialAccount({
    headers: new Headers({ cookie, origin: BASE }),
    body: {
      provider: CALENDAR_PROVIDER,
      callbackURL: `${PAGE}?connected=1`,
      errorCallbackURL: PAGE,
      ...(adding ? { scopes: [ADDING_SCOPE] } : {}),
    },
    asResponse: true,
  });
  return () => comeBack(auth, started, cookie);
}
async function connectCalendar() {
  const back = await (await leaveForGoogle())();
  expect(back.headers.get("location")).toBe(`${PAGE}?connected=1`);
}

/** A calendar connected earlier, with what HQ kept about it. */
async function hasCalendar(p: { id: string; accountId: string }) {
  await t.db.insert(signInMethods).values({
    id: `calendar-${p.accountId}`,
    accountId: GOOGLE_ACCOUNT,
    providerId: CALENDAR_PROVIDER,
    userId: p.accountId,
    accessToken: "made-up-access",
    refreshToken: "made-up-refresh",
    scope: CALENDAR_SCOPES.join(","),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await t.db.insert(hiddenGoogleCalendars).values({
    memberId: p.id,
    calendarId: "classes@group.calendar.google.com",
  });
  await t.db.insert(notBusyGoogleCalendars).values({
    memberId: p.id,
    calendarId: "classes@group.calendar.google.com",
  });
  await t.db.insert(memberEventCopies).values({
    eventId: crypto.randomUUID(),
    memberId: p.id,
    googleCalendarId: GOOGLE_ACCOUNT,
  });
}
const hasGoogleSignIn = (p: { accountId: string }) =>
  t.db.insert(signInMethods).values({
    id: `google-${p.accountId}`,
    accountId: `google-${p.accountId}`,
    providerId: "google",
    userId: p.accountId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
/** As if they had only ever signed in with Google. */
const forgetPassword = (p: { accountId: string }) =>
  t.db
    .delete(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, p.accountId),
        eq(signInMethods.providerId, "credential"),
      ),
    );

const calendarConnections = () =>
  t.db
    .select()
    .from(signInMethods)
    .where(eq(signInMethods.providerId, CALENDAR_PROVIDER));
const calendarAudit = async () =>
  (
    await t.db
      .select()
      .from(auditLog)
      .where(
        or(
          like(auditLog.action, "google-calendar.%"),
          eq(auditLog.recordName, "Google Calendar"),
        ),
      )
  ).map((a) => ({
    actor: a.actorMemberId,
    summary: a.summary,
    record: [a.recordType, a.recordId, a.recordName],
  }));
const queued = async (kind: string) =>
  (await t.db.select().from(outbox).where(eq(outbox.kind, kind))).map(
    (r) => r.payload as Record<string, unknown>,
  );

/** Asks for a reset link, or takes the one an officer sent, and uses it. */
async function useLink() {
  const [sent] = (await queued(RESET_EMAIL_KIND)).slice(-1);
  let url = String(sent!.url);
  if (sent!.byMemberId) {
    // An officer's link is made as its email goes.
    await sendPasswordResetEmail(async ({ emails }) => {
      url = /https?:\S+/.exec(emails[0]!.text)![0];
    })({ db: t.db, payload: sent!, step: (_, fn) => fn() });
  }
  const token = new URL(url).pathname.split("/").pop();
  return post("/reset-password", { token, newPassword: NEW_PASSWORD });
}
const askForLink = () =>
  post("/request-password-reset", {
    email: EMAIL,
    redirectTo: "/reset-password",
  });

// The emails about the member's account, carried out by HQ's own jobs.
const TOLD = [CALENDAR_EMAIL, PASSWORD_CHANGED_KIND, "google-sign-in-email"];
async function deliver() {
  mail.sent.length = 0;
  const kinds = await t.db.selectDistinct({ kind: outbox.kind }).from(outbox);
  const { failed } = await processOutbox(t.db, handlers, {
    leave: kinds.map((k) => k.kind).filter((k) => !TOLD.includes(k)),
  });
  expect(failed).toBe(0);
  return [...mail.sent];
}

const connectedText = (canDo: string) =>
  `Google Calendar was connected to your APO App account on Thu, Mar 18 at 4:12 PM, with the Google account ${GOOGLE_ACCOUNT}. ${canDo} If that wasn't you, reset your password now, which disconnects Google Calendar too:\n${BASE}/forgot-password\n`;

describe("On the test database", () => {
  beforeEach(() => setUp(createTestDb));

  it("Confirm connecting Google Calendar emails the member's sign-in address and notes it in the audit log, again on reconnecting", async () => {
    pinClock(AT);
    await connectCalendar();

    expect(await calendarConnections()).toHaveLength(1);
    const noted = {
      actor: member.id,
      summary: expect.stringMatching(/^Connected/),
      record: ["member", member.id, "Google Calendar"],
    };
    expect(await calendarAudit()).toEqual([noted]);
    const sent = await deliver();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: CALENDAR_EMAIL,
      to: { name: "Jordan Lee", address: EMAIL },
      subject: "Google Calendar was connected to your APO App account",
    });
    expect(sent[0]!.text.startsWith("Hi Jordan,\n\n")).toBe(true);
    expect(sent[0]!.text).toContain(
      connectedText(
        "APO App can now read your calendar and add the events you sign up for to it.",
      ),
    );
    expect(sent[0]!.text).toMatch(
      /\nTo stop sharing your calendar, disconnect it in Settings, under Google Calendar\.\n$/,
    );
    expect(sent[0]!.html).toContain(`href="${BASE}/forgot-password"`);
    expect(sent[0]!.html).toContain(">Reset your password</a>");

    // Connecting the same Google account again tells them again.
    await connectCalendar();
    expect(await calendarConnections()).toHaveLength(1);
    expect(await calendarAudit()).toEqual([noted, noted]);
    const again = await deliver();
    expect(again.map((e) => [e.kind, e.to.address])).toEqual([
      [CALENDAR_EMAIL, EMAIL],
    ]);
  });

  it("Confirm the connected email says only that APO App reads the calendar while adding events is off", async () => {
    vi.stubEnv("APP_SWITCHES", "on except calendar-adding");
    clearSwitchCache();
    pinClock(AT);
    await connectCalendar();

    const sent = await deliver();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain(
      connectedText("APO App can now read your calendar."),
    );
  });

  const BOTH_LAST =
    "You can connect them again in Settings, under Account and Google Calendar.";
  const CALENDAR_LAST =
    "You can connect Google Calendar again in Settings, under Google Calendar.";

  it.each([
    {
      from: "a Forgot password link",
      officer: false,
      first: false,
      signIn: false,
      subject: "Your APO App password was changed",
      happened:
        "Your password was changed on Thu, Mar 18 at 4:12 PM, and Google Calendar was disconnected.",
      last: CALENDAR_LAST,
    },
    {
      from: "the link an officer's reset sent",
      officer: true,
      first: false,
      signIn: false,
      subject: "Your APO App password was changed",
      happened:
        "Your password was changed on Thu, Mar 18 at 4:12 PM, and Google Calendar was disconnected.",
      last: CALENDAR_LAST,
    },
    {
      from: "a Forgot password link, as a first password, with Google sign-in too",
      officer: false,
      first: true,
      signIn: true,
      subject: "A password was set for your APO App account",
      happened:
        "A password was set for your APO App account on Thu, Mar 18 at 4:12 PM, and Google sign-in and Google Calendar were disconnected. You can sign in with the password and your email.",
      last: BOTH_LAST,
    },
  ])(
    "Confirm a new password from $from ends a Google Calendar connection, and the one email says so",
    async ({ officer, first, signIn, subject, happened, last }) => {
      await hasCalendar(member);
      if (signIn) await hasGoogleSignIn(member);
      if (first) await forgetPassword(member);
      if (officer) {
        const alex = await person("alex@example.test", "Alex");
        await t.db.insert(admins).values({ memberId: alex.id });
        expect(
          await forcePasswordReset(
            t.db,
            { memberId: alex.id },
            { memberId: member.id },
          ),
        ).toMatchObject({ ok: true });
        // The reset alone leaves the calendar: the new password ends it.
        expect(await calendarConnections()).toHaveLength(1);
      } else {
        await askForLink();
      }
      pinClock(AT);

      expect((await useLink()).status).toBe(200);

      // Gone the way the member's own Disconnect does it.
      expect(await calendarConnections()).toEqual([]);
      expect(
        await t.db
          .select()
          .from(hiddenGoogleCalendars)
          .where(eq(hiddenGoogleCalendars.memberId, member.id)),
      ).toEqual([]);
      expect(
        await t.db
          .select()
          .from(notBusyGoogleCalendars)
          .where(eq(notBusyGoogleCalendars.memberId, member.id)),
      ).toEqual([]);
      expect(
        await t.db
          .select()
          .from(memberEventCopies)
          .where(eq(memberEventCopies.memberId, member.id)),
      ).toEqual([]);
      const revokes = await queued("google-calendar-revoke");
      expect(revokes).toHaveLength(1);
      expect(revokes[0]).toMatchObject({ token: "made-up-refresh" });
      expect(await calendarAudit()).toEqual([
        expect.objectContaining({
          summary: expect.stringMatching(/^Disconnected/),
          record: ["member", member.id, "Google Calendar"],
        }),
      ]);
      expect(await queued(CALENDAR_EMAIL)).toEqual([]);

      const sent = await deliver();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        kind: PASSWORD_CHANGED_KIND,
        to: { address: EMAIL },
        subject,
        text: `Hi Jordan,\n\n${happened} If that wasn't you, reset it now:\n${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n\n${last}\n`,
      });
      expect(sent[0]!.html.endsWith(`<p>${last}</p>`)).toBe(true);
    },
  );

  it("Confirm a new password with no Google Calendar connected records and says nothing about it", async () => {
    await askForLink();
    pinClock(AT);

    expect((await useLink()).status).toBe(200);

    expect(await calendarAudit()).toEqual([]);
    expect(await queued("google-calendar-revoke")).toEqual([]);
    const sent = await deliver();
    expect(sent.map((e) => e.text)).toEqual([
      `Hi Jordan,\n\nYour password was changed on Thu, Mar 18 at 4:12 PM. If that wasn't you, reset it now:\n${BASE}/forgot-password\n\nIf the email with the link doesn't come, talk to an officer.\n`,
    ]);
  });
});

describeOnPostgres("On a real Postgres, where two requests overlap", () => {
  /** The advisory lock the calendar connection waits on before it's saved, while a test holds it. */
  const SAVING = 7_310_113;
  let pg: Awaited<ReturnType<typeof createPostgresDb>>;
  beforeEach(() =>
    setUp(async () => {
      pg = await createPostgresDb();
      return pg;
    }),
  );

  it("Confirm a calendar connection isn't kept when a new password ends the session it was started from as it's saved", async () => {
    await pg.db.execute(
      sql.raw(`
        create function wait_to_save() returns trigger language plpgsql as $$
        begin
          perform pg_advisory_xact_lock_shared(${SAVING});
          return new;
        end $$;
        create trigger wait_to_connect before insert on "account"
        for each row when (new.provider_id = '${CALENDAR_PROVIDER}')
        execute function wait_to_save()
      `),
    );
    const back = await leaveForGoogle();
    await askForLink();

    const release = await pg.hold({
      text: "select pg_advisory_xact_lock($1)",
      values: [SAVING],
    });
    let answer: Promise<Response>;
    try {
      answer = back();
      await pg.heldUp(1);
      expect((await useLink()).status).toBe(200);
    } finally {
      await release();
    }
    const res = await answer;

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `${PAGE}?error=unable_to_link_account`,
    );
    expect(await calendarConnections()).toEqual([]);
    // What Google granted is handed back, not left with HQ's access.
    expect(await queued("google-calendar-revoke")).toEqual([
      expect.objectContaining({ token: expect.stringMatching(/\S/) }),
    ]);
    expect(await calendarAudit()).toEqual([]);
    expect(await queued(CALENDAR_EMAIL)).toEqual([]);
  });
});
