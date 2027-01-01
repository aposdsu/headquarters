import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { chapterSettings, members, outbox } from "@/server/db/schema.ts";
import { sendConfirmEmail, startEmailChange } from "@/server/email-change.ts";
import { groupEmailCopy } from "@/server/email/group-email.ts";
import { inviteEmail } from "@/server/email/invite.ts";
import {
  officerResetEmail,
  resetEmail,
} from "@/server/email/password-reset.ts";
import { buildMessage, type Email } from "@/server/email/send.ts";
import { sendSystemAdminLinkEmail } from "@/server/email/system-admin-link.ts";
import { twoStepCodeEmail } from "@/server/email/two-step-code.ts";
import { createTestDb } from "../support/db.ts";
import { accountSetting } from "../support/google-accounts.ts";
import { readMessage } from "../acceptance/mail-reading.ts";
import {
  linkTexts,
  logos,
  visible,
} from "../acceptance/email-template-helpers.ts";

// Every kind of email the app sends goes out in the shared template (#1047),
// and the ones with a main action have a button and the plain link, in the
// HTML and the plain text. Messages are built only; nothing is sent.

const SITE = "https://hq.example.test";
let t: Awaited<ReturnType<typeof createTestDb>>;

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_URL", SITE);
  for (const [name, value] of Object.entries(
    accountSetting("sending", "notifications@example.test", "1//0g-token"),
  ))
    vi.stubEnv(name, value);
  t = await createTestDb();
  await t.db.insert(chapterSettings).values([
    { name: "name", value: "Alpha Phi Omega" },
    { name: "appName", value: "APO SDSU App" },
  ]);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

const to = { name: "Sam Lee", address: "sam@example.test" };

/** Captures what a handler would send. */
const capture = () => {
  const sent: Email[] = [];
  const send = (async ({ emails }: { emails: Email[] }) => {
    sent.push(...emails);
  }) as never;
  return { sent, send };
};

async function message(email: Email) {
  const raw = await buildMessage(t.db, email);
  return readMessage(JSON.stringify({ raw: raw.toString("base64url") }));
}

const plainEmail = (kind: string, extra: Partial<Email> = {}): Email => ({
  kind,
  to,
  subject: `About ${kind}`,
  text: "Something happened.",
  html: "<p>Something happened.</p>",
  footer: "This email is about your account, so it always comes.",
  ...extra,
});

/** The emails with a main action, as the app builds them. */
async function withAction(): Promise<
  { name: string; email: Email; url: string }[]
> {
  const out: { name: string; email: Email; url: string }[] = [];
  const add = (name: string, email: Email, url: string) =>
    out.push({ name, email, url });

  const invite = `${SITE}/accept/abc123`;
  add(
    "invitation",
    inviteEmail({
      app: "APO SDSU App",
      chapter: "Alpha Phi Omega",
      inviter: "Priya Raman",
      to,
      url: invite,
      until: "Fri, Feb 19",
    }),
    invite,
  );
  const reset = `${SITE}/api/auth/reset-password/tok123?callbackURL=%2Freset-password`;
  add(
    "password reset",
    resetEmail({
      app: "APO SDSU App",
      firstName: "Sam",
      address: to.address,
      url: reset,
    }),
    reset,
  );
  for (const hadPassword of [true, false]) {
    add(
      `officer password reset (had password: ${hadPassword})`,
      officerResetEmail({
        app: "APO SDSU App",
        firstName: "Sam",
        address: to.address,
        url: reset,
        officer: "Priya Raman",
        hadPassword,
        googleEnded: false,
      }),
      reset,
    );
  }

  // System admin sign-in links, as the handler sends them.
  for (const what of ["email", "password"] as const) {
    const url = `${SITE}/system/link/${what}-tok`;
    const { sent, send } = capture();
    await sendSystemAdminLinkEmail(send)({
      payload: {
        linkId: crypto.randomUUID(),
        what,
        to: to.address,
        firstName: "Sam",
        url,
      },
      db: t.db,
      step: async (_n: string, fn: () => Promise<void>) => fn(),
    });
    add(`system admin link (${what})`, sent[0]!, url);
  }

  // The email change confirmation, from a real waiting change.
  const { id: accountId } = await createAccount(t.db, {
    email: "old@example.test",
    password: "a-long-made-up-password",
    name: "Sam",
  });
  const [member] = await t.db
    .insert(members)
    .values({
      firstName: "Sam",
      lastName: "Lee",
      email: "old@example.test",
      accountId,
    })
    .returning();
  await t.db.transaction((tx) =>
    startEmailChange(tx, {
      memberId: member!.id,
      email: "new@example.test",
      byMemberId: member!.id,
    }),
  );
  const [row] = await t.db.select().from(outbox);
  const payload = row!.payload as { url: string };
  const { sent, send } = capture();
  await sendConfirmEmail(send)({
    payload: row!.payload,
    db: t.db,
    step: async (_n: string, fn: () => Promise<void>) => fn(),
  });
  add("email change confirmation", sent[0]!, payload.url);
  return out;
}

it("Confirm every email that has a main action has a button link and the plain link, in the HTML and the plain text", async () => {
  const emails = await withAction();
  expect(emails.length).toBeGreaterThanOrEqual(7);
  for (const { name, email, url } of emails) {
    const m = await message(email);
    const texts = linkTexts(m.html, url);
    // A button: a link with words on it, and the address as its own link.
    expect(
      texts.some((x) => x !== url && x.length > 0),
      `${name}: button`,
    ).toBe(true);
    expect(texts, `${name}: plain link`).toContain(url);
    expect(m.html, `${name}: Outlook button`).toMatch(/v:roundrect/);
    expect(m.plain, `${name}: text`).toContain(url);
  }
});

it("Confirm every kind of email goes through the template with the logo and a footer", async () => {
  const kinds: Email[] = [
    ...(await withAction()).map((x) => x.email),
    twoStepCodeEmail({
      app: "APO SDSU App",
      address: to.address,
      code: "123456",
    }),
    groupEmailCopy({
      to: { ...to, firstName: "Sam" },
      subject: "Chapter news",
      body: "<p>Hello everyone</p>",
      sender: { name: "Priya Raman", firstName: "Priya", email: null },
      audience: "everyone",
      app: "APO SDSU App",
    }),
    ...[
      "password-changed-email",
      "two-step-reset-email",
      "system-admin-sign-in-email",
      "google-sign-in-email",
      "google-calendar-email",
      "event-cancelled-email",
    ].map((kind) => plainEmail(kind)),
    ...["weekly-events", "message-unread", "announcement", "event-changed"].map(
      (kind) =>
        plainEmail(kind, {
          footer: undefined,
          unsubscribe: { url: `${SITE}/unsubscribe/${kind}` },
        }),
    ),
  ];
  for (const email of kinds) {
    const m = await message(email);
    expect(m.html, email.kind).toContain('id="hq-email"');
    const [logo, ...more] = logos(m.html);
    expect(more, email.kind).toEqual([]);
    expect(logo, email.kind).toMatch(
      /src="https?:\/\/[^"]+\/icons\/mark-96\.png"/,
    );
    expect(m.html, email.kind).not.toMatch(/data:image|<svg/i);
    const footer = visible(m.html);
    expect(footer, email.kind).toContain(
      "Sent by APO SDSU App for Alpha Phi Omega",
    );
    expect(footer, email.kind).toContain("About");
    expect(footer, email.kind).toContain("Privacy notice");
    expect(linkTexts(m.html, `${SITE}/about`), email.kind).toContain("About");
    expect(linkTexts(m.html, `${SITE}/privacy`), email.kind).toContain(
      "Privacy notice",
    );
    expect(m.plain, email.kind).toContain(`${SITE}/about`);
    expect(m.plain, email.kind).toContain(`${SITE}/privacy`);
    if (email.unsubscribe) {
      expect(footer, email.kind).toContain("Turn off these emails");
      expect(footer, email.kind).toContain("Notification settings");
    }
  }
});

it("Confirm no email is composed outside the template", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) files.push(full);
    }
  };
  walk(path.join(import.meta.dirname, "../../server"));
  const composing = files
    .filter((f) => /MailComposer|nodemailer/.test(readFileSync(f, "utf8")))
    .map((f) =>
      path
        .relative(path.join(import.meta.dirname, "../.."), f)
        .replaceAll("\\", "/"),
    )
    .sort();
  expect(composing).toEqual(["server/email/send.ts"]);
});
