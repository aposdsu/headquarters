import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import {
  confirmEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change.ts";
import { changeInvitationEmail } from "@/server/actions/invitations.ts";
import { previewMemberUpdate } from "@/server/actions/member-update.ts";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  emailSends,
  featureSwitches,
  grants,
  invitations,
  members,
  outbox,
  pushSubscriptions,
  rolePermissions,
  roles,
  sessions,
  terms,
  verifications,
} from "@/server/db/schema.ts";
import {
  CONFIRM_KIND,
  getPendingEmailChange,
  INVITATION_MOVED_KIND,
  sendInvitationMovedEmail,
} from "@/server/email-change.ts";
import type { Email } from "@/server/email/send.ts";
import {
  newInvitationToken,
  queueInvitationEmail,
  readInvitationLink,
} from "@/server/invitations.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { Waiting } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let switches: string | undefined;
const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  switches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db
    .insert(featureSwitches)
    .values({ name: "force-password-reset", state: "everyone" });
});
afterEach(async () => {
  if (switches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = switches;
  unpinClock();
  clearSwitchCache();
  await t.close();
});

/** A member who signs in; an admin, who has every permission, when asked. */
async function member(name: string, admin = false) {
  const email = `${name}@example.test`;
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: "a-long-made-up-password",
    name,
  });
  const [m] = await t.db
    .insert(members)
    .values({ firstName: name, lastName: "Lee", email, accountId })
    .returning();
  if (admin) await t.db.insert(admins).values({ memberId: m.id });
  return m;
}

it("an officer can't change their own sign-in email without their password", async () => {
  const officer = await member("officer", true);
  const own = await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: officer.id, email: "elsewhere@example.test" },
  );
  expect(own).toMatchObject({ ok: false, error: "forbidden" });
  expect(await getPendingEmailChange(t.db, officer.id)).toBeNull();
});

it("sending the link again gives it a fresh 7 days", async () => {
  const officer = await member("officer", true);
  const pat = await member("pat");
  const asked = await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: pat.id, email: "pat.new@example.test" },
  );
  expect(asked.ok).toBe(true);

  pinClock(new Date(Date.parse("2027-02-10T20:00:00Z") + 6 * DAY));
  const again = await resendEmailChange(
    t.db,
    { memberId: pat.id },
    { memberId: pat.id },
  );
  expect(again.ok).toBe(true);
  const pending = await getPendingEmailChange(t.db, pat.id);
  expect(pending!.expiresAt.getTime() - pending!.sentAt.getTime()).toBe(
    7 * DAY,
  );

  // Past the first link's 7 days, the new one still works.
  pinClock(new Date(Date.parse("2027-02-10T20:00:00Z") + 8 * DAY));
  expect(await getPendingEmailChange(t.db, pat.id)).not.toBeNull();
});

it("no officer changes the sign-in email of someone who can change permissions, one by one or from the member list", async () => {
  const officer = await member("officer", true);
  const other = await member("riley", true);
  const email = "elsewhere@example.test";
  expect(
    await changeMemberEmail(
      t.db,
      { memberId: officer.id },
      { memberId: other.id, email },
    ),
  ).toMatchObject({ ok: false, error: "forbidden" });

  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  clearSwitchCache();
  const preview = await previewMemberUpdate(
    t.db,
    { memberId: officer.id },
    { columns: ["HQ ID", "Email"], rows: [[other.id, email]] },
  );
  expect(preview).toMatchObject({
    ok: true,
    data: {
      members: [],
      skipped: [
        {
          label: "Can't change",
          reason: expect.stringContaining("can change permissions"),
        },
      ],
    },
  });
  expect(await getPendingEmailChange(t.db, other.id)).toBeNull();
});

it("a change an officer asked for stops working once the member can change permissions", async () => {
  const officer = await member("officer", true);
  const pat = await member("pat");
  await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: pat.id, email: "pat.new@example.test" },
  );
  await t.db.insert(admins).values({ memberId: pat.id });
  const [row] = await t.db
    .select()
    .from(outbox)
    .where(eq(outbox.kind, CONFIRM_KIND));
  const { url } = row!.payload as { url: string };
  expect(
    await confirmEmailChange(t.db, url.slice(url.lastIndexOf("/") + 1)),
  ).toEqual({ ok: false, error: "expired" });
});

it("takes the address they sign in with when their record has another, with no link", async () => {
  const officer = await member("officer", true);
  const pat = await member("pat");
  const typed = () =>
    t.db
      .update(members)
      .set({ email: "typed@example.test", emailBouncedAt: new Date() })
      .where(eq(members.id, pat.id));
  const record = async () =>
    (await t.db.select().from(members).where(eq(members.id, pat.id)))[0]!;
  const change = { memberId: pat.id, email: "PAT@example.test" };

  await typed();
  expect(
    await changeMemberEmail(t.db, { memberId: officer.id }, change),
  ).toMatchObject({ ok: true, data: { waiting: false } });
  expect(await record()).toMatchObject({
    email: "pat@example.test",
    emailBouncedAt: null,
  });
  expect(await t.db.select().from(outbox)).toHaveLength(0);
  // Matching already, there's nothing to change.
  expect(
    await changeMemberEmail(t.db, { memberId: officer.id }, change),
  ).toMatchObject({ error: "invalid-input" });

  // The member can do the same, with their password.
  await typed();
  const own = { email: "pat@example.test", password: "not-the-password" };
  expect(
    await requestEmailChange(t.db, { memberId: pat.id }, own),
  ).toMatchObject({ fieldErrors: { password: [expect.any(String)] } });
  expect(
    await requestEmailChange(
      t.db,
      { memberId: pat.id },
      { ...own, password: "a-long-made-up-password" },
    ),
  ).toMatchObject({ ok: true, data: { waiting: false } });
  expect((await record()).email).toBe("pat@example.test");
});

const NOW = Date.parse("2027-02-10T20:00:00Z");
const CANT =
  /^Only someone who can change permissions can change (.+)'s email, because \1 will be able to change them\. Ask an admin to do it\.$/;

/** Terms made once each, so a test can name one that hasn't started. */
async function makeTerm(name: string, startsOn: string, endsOn: string) {
  const [term] = await t.db
    .insert(terms)
    .values({ name, startsOn, endsOn, isCurrent: name === "Spring 2027" })
    .returning();
  return term!.id;
}

async function give(memberId: string, termId: string, permissions: string[]) {
  const [role] = await t.db
    .insert(roles)
    .values({ name: `Role ${memberId} ${termId}` })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await t.db.insert(grants).values({ roleId: role!.id, termId, memberId });
}

/** Someone invited who hasn't made an account; their email went out yesterday. */
async function invited(name: string, sentAt = new Date(NOW - DAY)) {
  const email = `${name}@example.test`;
  const [m] = await t.db
    .insert(members)
    .values({ firstName: name, lastName: "Lee", email })
    .returning();
  await t.db.insert(invitations).values({
    memberId: m!.id,
    tokenHash: `hash-${name}`,
    sentAt,
    expiresAt: new Date(NOW + 6 * DAY),
  });
  return { id: m!.id, email };
}

const moved = () =>
  t.db.select().from(outbox).where(eq(outbox.kind, INVITATION_MOVED_KIND));

it("keeps the email of someone invited to change permissions, now or next term, for those who can", async () => {
  const spring = await makeTerm("Spring 2027", "2027-01-19", "2027-05-14");
  const fall = await makeTerm("Fall 2027", "2027-08-23", "2027-12-14");
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  clearSwitchCache();
  const admin = await member("admin", true);
  const officer = await member("officer");
  await give(officer.id, spring, [
    "edit-member-details",
    "invite-and-import-members",
    "manage-the-roster",
    "force-a-password-reset",
  ]);
  const by = { memberId: officer.id };
  const now = await invited("now");
  await give(now.id, spring, ["change-permissions"]);
  const next = await invited("next");
  await give(next.id, fall, ["change-permissions"]);

  for (const target of [now, next]) {
    const input = { memberId: target.id, email: `new-${target.email}` };
    for (const change of [changeMemberEmail, changeInvitationEmail]) {
      expect(await change(t.db, by, input)).toMatchObject({
        fieldErrors: { email: [expect.stringMatching(CANT)] },
      });
    }
    expect(
      await previewMemberUpdate(t.db, by, {
        columns: ["HQ ID", "Email"],
        rows: [[input.memberId, input.email]],
      }),
    ).toMatchObject({
      data: {
        members: [],
        skipped: [
          { label: "Can't change", reason: expect.stringMatching(CANT) },
        ],
      },
    });
  }
  expect(await moved()).toHaveLength(0);

  expect(
    await changeInvitationEmail(
      t.db,
      { memberId: admin.id },
      { memberId: next.id, email: "right@example.test" },
    ),
  ).toMatchObject({ ok: true });
  // Anyone else's is the officer's to correct, as before.
  const other = await invited("other");
  expect(
    await changeMemberEmail(t.db, by, {
      memberId: other.id,
      email: "right.too@example.test",
    }),
  ).toMatchObject({ ok: true, data: { invited: true } });
});

it("tells the old address when an invitation that went out moves", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  clearSwitchCache();
  const admin = await member("admin", true);
  const change = (memberId: string, email: string) =>
    changeInvitationEmail(t.db, { memberId: admin.id }, { memberId, email });

  // Not out yet, bouncing, or the same address: nobody to tell.
  const waiting = await invited("waiting", new Date(NOW + DAY));
  await change(waiting.id, "waiting.new@example.test");
  const bouncing = await invited("bouncing");
  await t.db
    .update(members)
    .set({ emailBouncedAt: new Date(NOW) })
    .where(eq(members.id, bouncing.id));
  await change(bouncing.id, "bouncing.new@example.test");
  const pat = await invited("Pat");
  // Its email went out, as every email HQ sends is recorded.
  await t.db.insert(emailSends).values({
    jobKey: "invite-email:pat",
    address: "pat@example.test",
    kind: "invite-email",
    sentAt: new Date(NOW - DAY),
  });
  await change(pat.id, "PAT@example.test");
  expect(await moved()).toHaveLength(0);

  await change(pat.id, "elsewhere@example.test");
  const [row, ...more] = await moved();
  expect(more).toHaveLength(0);
  const sent: Email[] = [];
  await sendInvitationMovedEmail(async ({ emails }) => {
    sent.push(...emails);
  })({ payload: row!.payload, db: t.db, step: async (_n, run) => run() });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.to.address.toLowerCase()).toBe("pat@example.test");
  expect(sent[0]!.text).toContain("admin Lee changed where your invitation");
  expect(sent[0]!.text).not.toContain("elsewhere@example.test");
});

/** An officer's change waiting on its link, and the link's token. */
async function officersChange() {
  const spring = await makeTerm("Spring 2027", "2027-01-19", "2027-05-14");
  const officer = await member("officer");
  await give(officer.id, spring, ["force-a-password-reset"]);
  const pat = await member("pat");
  await changeMemberEmail(
    t.db,
    { memberId: officer.id },
    { memberId: pat.id, email: "pat.new@example.test" },
  );
  const [row] = await t.db
    .select()
    .from(outbox)
    .where(eq(outbox.kind, CONFIRM_KIND));
  const { url } = row!.payload as { url: string };
  return { officer, pat, token: url.slice(url.lastIndexOf("/") + 1) };
}

it("an officer's change works only while they're a member who may make it", async () => {
  const { officer, pat, token } = await officersChange();
  const expired = { ok: false, error: "expired" };
  const [grant] = await t.db.select().from(grants);
  await t.db.delete(grants);
  expect(await confirmEmailChange(t.db, token)).toEqual(expired);
  await t.db.insert(grants).values(grant!);
  await t.db
    .update(members)
    .set({ removedAt: new Date(NOW) })
    .where(eq(members.id, officer.id));
  expect(await confirmEmailChange(t.db, token)).toEqual(expired);
  const [account] = await t.db
    .select()
    .from(accounts)
    .where(eq(accounts.id, pat.accountId!));
  expect(account!.email).toBe("pat@example.test");

  await t.db
    .update(members)
    .set({ removedAt: null })
    .where(eq(members.id, officer.id));
  expect(await confirmEmailChange(t.db, token)).toMatchObject({ ok: true });
});

it("a confirmed email ends password links and every other session", async () => {
  const { officer, pat, token } = await officersChange();
  const later = new Date(NOW + DAY);
  const session = (id: string, userId: string) => ({
    id,
    userId,
    token: `token-${id}`,
    expiresAt: later,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
  });
  await t.db
    .insert(sessions)
    .values([
      session("here", pat.accountId!),
      session("elsewhere", pat.accountId!),
      session("officer", officer.accountId!),
    ]);
  const device = (endpoint: string) => ({
    memberId: pat.id,
    endpoint,
    p256dh: "key",
    auth: "auth",
  });
  await t.db
    .insert(pushSubscriptions)
    .values([
      device("https://fcm.googleapis.com/here"),
      device("https://fcm.googleapis.com/elsewhere"),
    ]);
  const link = (id: string, value: string) => ({
    id,
    identifier: `reset-password:${id}`,
    value,
    expiresAt: later,
  });
  await t.db
    .insert(verifications)
    .values([
      link("pats", pat.accountId!),
      link("officers", officer.accountId!),
    ]);

  expect(
    await confirmEmailChange(t.db, token, {
      sessionId: "here",
      device: "https://fcm.googleapis.com/here",
    }),
  ).toMatchObject({ ok: true });
  const left = await t.db.select().from(sessions);
  expect(left.map((s) => s.id).sort()).toEqual(["here", "officer"]);
  const devices = await t.db.select().from(pushSubscriptions);
  expect(devices.map((d) => d.endpoint)).toEqual([
    "https://fcm.googleapis.com/here",
  ]);
  const links = await t.db.select().from(verifications);
  expect(links.map((v) => v.id)).toEqual(["officers"]);
});

it("limits wrong passwords when changing your own email", async () => {
  const pat = await member("pat");
  const ask = (password: string, email = "pat.new@example.test") =>
    requestEmailChange(t.db, { memberId: pat.id }, { email, password });
  const right = "a-long-made-up-password";
  // A mistake in the address isn't a wrong password.
  for (let i = 0; i < 11; i++) await ask(right, "not an address");
  for (let i = 0; i < 10; i++) {
    expect(await ask("wrong")).toMatchObject({
      fieldErrors: { password: ["That's not your password."] },
    });
  }
  expect(await ask(right)).toMatchObject({
    fieldErrors: {
      password: ["Too many tries. Try again in a few minutes."],
    },
  });
  expect(await getPendingEmailChange(t.db, pat.id)).toBeNull();
  pinClock(new Date(NOW + 10 * 60_000));
  expect(await ask(right)).toMatchObject({ ok: true });
});

it("sends five links to a new email in 15 minutes and twenty in a day, however they're asked for", async () => {
  const pat = await member("pat");
  const other = await member("other");
  const password = "a-long-made-up-password";
  const ask = (who: string, email = "pat.new@example.test") =>
    requestEmailChange(t.db, { memberId: who }, { email, password });
  const again = () =>
    resendEmailChange(t.db, { memberId: pat.id }, { memberId: pat.id });
  const links = async () =>
    (await t.db.select().from(outbox)).filter((r) => r.kind === CONFIRM_KIND)
      .length;

  expect(await ask(pat.id)).toMatchObject({ ok: true });
  for (let i = 0; i < 3; i++) expect(await again()).toMatchObject({ ok: true });
  // Asking for another address is one more link, not a new start.
  expect(await ask(pat.id, "pat.two@example.test")).toMatchObject({ ok: true });
  const sent = await links();
  const soon = "Too many tries. Wait 15 minutes and try again.";
  expect(await again()).toMatchObject({
    ok: false,
    fieldErrors: { "": [soon] },
  });
  expect(await ask(pat.id)).toMatchObject({
    ok: false,
    fieldErrors: { email: [soon] },
  });
  expect(await links()).toBe(sent);
  // The change that's waiting still is, and nobody else is held up.
  expect((await getPendingEmailChange(t.db, pat.id))?.email).toBe(
    "pat.two@example.test",
  );
  expect(await ask(other.id, "other.new@example.test")).toMatchObject({
    ok: true,
  });

  for (let quarter = 1; quarter <= 3; quarter++) {
    pinClock(new Date(NOW + quarter * 15 * 60_000));
    for (let i = 0; i < 5; i++) {
      expect(await again()).toMatchObject({ ok: true });
    }
  }
  pinClock(new Date(NOW + 4 * 15 * 60_000));
  expect(await again()).toMatchObject({
    ok: false,
    fieldErrors: {
      "": [
        "Too many tries today. Try again tomorrow, or ask an officer for help.",
      ],
    },
  });
});

it("tells the old address by whether an invitation reached it, not by when it was made", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  clearSwitchCache();
  const admin = await member("admin", true);
  const change = (memberId: string, email: string) =>
    changeInvitationEmail(t.db, { memberId: admin.id }, { memberId, email });

  // Its email is still in the outbox, though its time has come.
  const pat = await invited("pat", new Date(NOW));
  const [invitation] = await t.db
    .select()
    .from(invitations)
    .where(eq(invitations.memberId, pat.id));
  await queueInvitationEmail(t.db, invitation!.id, "token");
  await change(pat.id, "pat.two@example.test");
  expect(await moved()).toHaveLength(0);

  // One went out to this address, and another is waiting to.
  await t.db.insert(emailSends).values({
    jobKey: "invite-email:earlier",
    address: "pat.two@example.test",
    kind: "invite-email",
    sentAt: new Date(NOW),
  });
  await change(pat.id, "pat.three@example.test");
  expect((await moved()).map((row) => row.payload)).toMatchObject([
    { oldEmail: "pat.two@example.test", newEmail: "pat.three@example.test" },
  ]);
});

it("an officer who sends the link again takes the change on as theirs", async () => {
  const { officer, pat } = await officersChange();
  const [spring] = await t.db.select().from(terms);
  const second = await member("second");
  await give(second.id, spring!.id, ["force-a-password-reset"]);
  await t.db.delete(grants).where(eq(grants.memberId, officer.id));
  const again = (memberId: string) =>
    resendEmailChange(t.db, { memberId }, { memberId: pat.id });
  const newest = async () => {
    const rows = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, CONFIRM_KIND));
    const { url } = rows.at(-1)!.payload as { url: string };
    return url.slice(url.lastIndexOf("/") + 1);
  };

  // Its first officer can't make it any more, so the member can't send a link
  // that would open as expired.
  expect(await again(pat.id)).toMatchObject({ ok: false });
  expect(await again(second.id)).toMatchObject({ ok: true });
  expect((await getPendingEmailChange(t.db, pat.id))?.requestedByMemberId).toBe(
    second.id,
  );
  expect(await confirmEmailChange(t.db, await newest())).toMatchObject({
    ok: true,
    data: { byOfficer: true },
  });

  // One the member asked for stays theirs.
  await requestEmailChange(
    t.db,
    { memberId: pat.id },
    { email: "pat.own@example.test", password: "a-long-made-up-password" },
  );
  expect(await again(second.id)).toMatchObject({ ok: true });
  expect((await getPendingEmailChange(t.db, pat.id))?.requestedByMemberId).toBe(
    pat.id,
  );
});

it("a corrected address always replaces the invitation's link, sent again or not", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "some" });
  clearSwitchCache();
  const spring = await makeTerm("Spring 2027", "2027-01-19", "2027-05-14");
  const officer = await member("officer");
  await give(officer.id, spring, ["edit-member-details"]);
  const pat = await invited("pat");
  const { token, tokenHash } = newInvitationToken();
  await t.db
    .update(invitations)
    .set({ tokenHash })
    .where(eq(invitations.memberId, pat.id));
  const change = (email: string) =>
    changeMemberEmail(
      t.db,
      { memberId: officer.id },
      { memberId: pat.id, email },
    );
  const link = async () => (await readInvitationLink(t.db, token)).state;

  await change("PAT@example.test");
  expect(await link()).toBe("open");
  expect(await change("pat.new@example.test")).toMatchObject({
    ok: true,
    data: { invited: false },
  });
  expect(await link()).toBe("expired");
  expect(await moved()).toHaveLength(1);
});

it("a confirmed email ends sign-ins waiting for a code", async () => {
  const { officer, pat, token } = await officersChange();
  const waiting = (id: string, value: string) => ({
    id,
    identifier: `2fa-${id}`,
    value,
    expiresAt: new Date(NOW + DAY),
  });
  await t.db
    .insert(verifications)
    .values([
      waiting("pats", pat.accountId!),
      waiting("officers", officer.accountId!),
    ]);
  expect(await confirmEmailChange(t.db, token)).toMatchObject({ ok: true });
  const left = await t.db.select().from(verifications);
  expect(left.map((v) => v.id)).toEqual(["officers"]);
});

it("tells the old address only once a held invitation goes out", async () => {
  const admin = await member("admin", true);
  const pat = await invited("pat", new Date(NOW + DAY));
  const payload = {
    memberId: pat.id,
    sendId: crypto.randomUUID(),
    byMemberId: admin.id,
    oldEmail: "pat@example.test",
    newEmail: "pat.new@example.test",
  };
  const sent: Email[] = [];
  const deliver = () =>
    sendInvitationMovedEmail(async ({ emails }) => {
      sent.push(...emails);
    })({ payload, db: t.db, step: async (_name, run) => run() });
  await t.db
    .update(members)
    .set({ email: payload.newEmail })
    .where(eq(members.id, pat.id));
  await expect(deliver()).rejects.toThrow(Waiting);
  expect(sent).toHaveLength(0);
  pinClock(new Date(NOW + DAY));
  await deliver();
  expect(sent).toHaveLength(1);
});
