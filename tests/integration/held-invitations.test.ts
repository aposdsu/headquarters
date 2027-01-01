import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changeInvitationEmail,
  resendInvitation,
  sendHeldInvitations,
} from "@/server/actions/invitations.ts";
import { updateMembers } from "@/server/actions/member-update.ts";
import { changeMemberEmail, restoreMember } from "@/server/actions/members.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { countResend } from "@/server/officer-limits.ts";
import {
  admins,
  auditLog,
  emailSends,
  featureSwitchAudience,
  featureSwitches,
  invitations,
  members,
  outbox,
} from "@/server/db/schema.ts";
import {
  INVITATION_MOVED_KIND,
  sendInvitationMovedEmail,
} from "@/server/email-change.ts";
import {
  sendInvitationBatch,
  sendInvitationEmail,
} from "@/server/email/invite.ts";
import type { sendEmails } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  INVITE_EMAIL_KIND,
  heldInvitation,
  listInvitations,
  newInvitationToken,
  readInvitationLink,
} from "@/server/invitations.ts";
import { processOutbox, queueSideEffect } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// Invitations an import holds until someone sends them, through to the email:
// one sent always goes to the address on the record then, with a link that
// works, and one that couldn't be sent stays held or shows as not sent.

const DECEMBER = new Date("2026-12-22T20:00:00Z");
const KEEPS = { ...process.env };

let t: Awaited<ReturnType<typeof createTestDb>>;
let sent: { to: string; kind: string; text: string }[];
/** Can send invitations, and can't: both may correct an address. */
let inviter: { memberId: string };
let corrector: { memberId: string };

beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  clearSwitchCache();
  pinClock(DECEMBER);
  t = await createTestDb();
  sent = [];
  inviter = { memberId: await admin("Ina") };
  corrector = { memberId: await admin("Cory") };
  await t.db.insert(featureSwitches).values([
    { name: "invitations", state: "some" },
    { name: "roster", state: "everyone" },
    { name: "remove-members", state: "everyone" },
  ]);
  await t.db
    .insert(featureSwitchAudience)
    .values({ switchName: "invitations", memberId: inviter.memberId });
});
afterEach(async () => {
  unpinClock();
  process.env = { ...KEEPS };
  clearSwitchCache();
  await t.close();
});

async function admin(firstName: string) {
  const [m] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee" })
    .returning();
  await t.db.insert(admins).values({ memberId: m!.id });
  return m!.id;
}

/** Someone imported in December, whose invitation is held until it's sent. */
async function held(email: string | null = "pat@example.test") {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Reed", email })
    .returning();
  const { token, tokenHash } = newInvitationToken();
  const [invitation] = await t.db
    .insert(invitations)
    .values({ memberId: m!.id, tokenHash, ...heldInvitation(null) })
    .returning();
  return { id: m!.id, invitationId: invitation!.id, token };
}

const send: typeof sendEmails = async ({ emails, jobKey, db }) => {
  for (const { to, kind, text } of emails) {
    sent.push({ to: to.address, kind, text });
    // As the real one records it.
    await db.insert(emailSends).values({
      jobKey,
      address: to.address.toLowerCase(),
      kind,
      sentAt: new Date(),
    });
  }
};
const deliver = () =>
  processOutbox(t.db, {
    [INVITE_EMAIL_KIND]: sendInvitationEmail(send),
    [INVITE_BATCH_KIND]: sendInvitationBatch(send),
    [INVITATION_MOVED_KIND]: sendInvitationMovedEmail(send),
  });

/** Sends the held invitations, and delivers what that queued. */
async function sendAll(by = inviter) {
  const result = await sendHeldInvitations(t.db, by, {});
  expect(result).toMatchObject({ ok: true });
  expect(await deliver()).toMatchObject({ failed: 0 });
  return result;
}

const stateOf = async (invitationId: string) =>
  (await listInvitations(t.db)).find((i) => i.id === invitationId)?.state;
const linkIn = (text: string) => /\/invite\/(\S+)/.exec(text)![1]!;

const NEW = "pat.new@example.test";
type Actor = { memberId: string };
const ways: [string, (by: Actor, memberId: string) => Promise<boolean>][] = [
  [
    "the invitation list",
    async (by, memberId) =>
      (await changeInvitationEmail(t.db, by, { memberId, email: NEW })).ok,
  ],
  [
    "a profile",
    async (by, memberId) =>
      (await changeMemberEmail(t.db, by, { memberId, email: NEW })).ok,
  ],
  [
    "the Membership table",
    async (by, memberId) =>
      (await saveMemberRows(t.db, by, [{ memberId, email: NEW }]))!.saved
        .length === 1,
  ],
  [
    "an imported member list",
    async (by, memberId) =>
      (
        await updateMembers(t.db, by, {
          id: randomUUID(),
          columns: ["HQ ID", "Email"],
          rows: [[memberId, NEW]],
        })
      ).ok,
  ],
];

describe.each(ways)("an address corrected from %s", (name, correct) => {
  it("gets the held invitation when it is sent, with a link that works", async () => {
    const pat = await held();
    expect(await correct(inviter, pat.id)).toBe(true);
    await sendAll();
    expect(sent.map((s) => s.to)).toEqual([NEW]);
    expect(await readInvitationLink(t.db, linkIn(sent[0]!.text))).toMatchObject(
      { state: "open", email: NEW },
    );
    expect(await stateOf(pat.invitationId)).toBe("waiting");
  });

  it("gets it too when invitations are off for the officer, or nothing changes", async () => {
    const pat = await held();
    const may = await correct(corrector, pat.id);
    // These two are part of invitations, so they're off with them.
    expect(may).toBe(
      name !== "the invitation list" && name !== "an imported member list",
    );
    await sendAll();
    expect(sent.map((s) => s.to)).toEqual([may ? NEW : "pat@example.test"]);
    expect(await readInvitationLink(t.db, linkIn(sent[0]!.text))).toMatchObject(
      { state: "open" },
    );
    expect(await stateOf(pat.invitationId)).toBe("waiting");
  });
});

it("keeps a batch's copy still waiting, but not one already sent from it", async () => {
  expect(INVITE_BATCH_SIZE).toBeGreaterThan(1);
  const people = [
    await held("one@example.test"),
    await held("two@example.test"),
  ];
  await sendHeldInvitations(t.db, inviter, {});
  expect((await t.db.select().from(outbox)).map((o) => o.kind)).toEqual([
    INVITE_BATCH_KIND,
  ]);
  // The first goes out, then the second's turn fails.
  let calls = 0;
  await processOutbox(t.db, {
    [INVITE_BATCH_KIND]: sendInvitationBatch(async (work) => {
      if (++calls > 1) throw new Error("Gmail is down");
      await send(work);
    }),
  });
  expect(sent.map((s) => s.to)).toEqual(["one@example.test"]);

  for (const [i, p] of people.entries()) {
    await changeMemberEmail(t.db, corrector, {
      memberId: p.id,
      email: `new${i}@example.test`,
    });
  }
  // The link that went out stops working, and the list says so.
  expect((await readInvitationLink(t.db, people[0]!.token)).state).toBe(
    "expired",
  );
  expect(await stateOf(people[0]!.invitationId)).toBe("not-sent");
  expect(await stateOf(people[1]!.invitationId)).toBe("going-out");
  await deliver();
  expect(
    sent.filter((s) => s.kind === INVITE_EMAIL_KIND).map((s) => s.to),
  ).toEqual(["one@example.test", "new1@example.test"]);
});

it("leaves held the ones that can't be sent to, and sends them once they can", async () => {
  const removed = await held("removed@example.test");
  await t.db
    .update(members)
    .set({ removedAt: DECEMBER })
    .where(eq(members.id, removed.id));
  const bouncing = await held("bouncing@example.test");
  await t.db
    .update(members)
    .set({ emailBouncedAt: DECEMBER })
    .where(eq(members.id, bouncing.id));
  const added = await held(null);
  const ok = await held("ok@example.test");
  expect(await stateOf(ok.invitationId)).toBe("held");
  expect(await stateOf(added.invitationId)).toBe("no-email");

  expect(await sendAll()).toMatchObject({
    ok: true,
    data: { sent: 1, withoutEmail: 1 },
  });
  expect(sent.map((s) => s.to)).toEqual(["ok@example.test"]);
  expect(await stateOf(ok.invitationId)).toBe("waiting");
  // A second try has nothing left to send.
  sent = [];
  sent = [];
  expect(await sendAll()).toMatchObject({ data: { sent: 0 } });
  expect(sent).toEqual([]);

  await restoreMember(t.db, corrector, { memberId: removed.id });
  await changeMemberEmail(t.db, corrector, {
    memberId: bouncing.id,
    email: "bouncing@example.test",
  });
  await changeMemberEmail(t.db, corrector, {
    memberId: added.id,
    email: "added@example.test",
  });
  await sendAll();
  expect(sent.map((s) => s.to).sort()).toEqual([
    "added@example.test",
    "bouncing@example.test",
    "removed@example.test",
  ]);
});

it("sends a held invitation even when the day's resends are used up, since it is a first send", async () => {
  const pat = await held();
  for (let i = 0; i < 5; i++) await countResend(t.db, pat.invitationId);
  await expect(countResend(t.db, pat.invitationId)).rejects.toThrow();

  const result = await resendInvitation(t.db, inviter, {
    invitationId: pat.invitationId,
  });
  expect(result).toMatchObject({ ok: true, data: { goingOut: false } });
  expect(await stateOf(pat.invitationId)).not.toBe("held");
  // Its first send is logged as a send, not a repeat.
  const entries = await t.db
    .select({ summary: auditLog.summary })
    .from(auditLog);
  expect(entries.map((e) => e.summary)).toContain("Sent an invitation");
  expect(entries.map((e) => e.summary)).not.toContain(
    "Sent an invitation again",
  );
});

it("tells an old address nothing when it's put back before it is sent", async () => {
  const pat = await held();
  // An earlier invitation did reach it.
  await t.db.insert(emailSends).values({
    jobKey: "invite-email:first",
    address: "pat@example.test",
    kind: INVITE_EMAIL_KIND,
    sentAt: DECEMBER,
  });
  const change = (email: string) =>
    changeInvitationEmail(t.db, inviter, { memberId: pat.id, email });
  await change(NEW);
  await change("pat@example.test");
  await sendAll();
  expect(sent.map((s) => [s.kind, s.to])).toEqual([
    [INVITE_EMAIL_KIND, "pat@example.test"],
  ]);
});

it("tells an old address where the invitation goes in the end", async () => {
  const pat = await held();
  await t.db.insert(emailSends).values({
    jobKey: "invite-email:first",
    address: "pat@example.test",
    kind: INVITE_EMAIL_KIND,
    sentAt: DECEMBER,
  });
  for (const email of ["wrong@example.test", "last@example.test"]) {
    await changeInvitationEmail(t.db, inviter, { memberId: pat.id, email });
  }
  await sendAll();
  const notices = sent.filter((s) => s.kind === INVITATION_MOVED_KIND);
  expect(notices.map((s) => s.to)).toEqual(["pat@example.test"]);
  expect(notices[0]!.text).toMatch(/to l•+@example\.test/);
});

/** Gmail took the email, or didn't, and never answered. */
const unanswered: typeof sendEmails = async ({ emails, jobKey, db }) => {
  for (const { to, kind } of emails) {
    await db
      .insert(emailSends)
      .values({ jobKey, address: to.address.toLowerCase(), kind });
  }
  throw new Error("Gmail didn't answer");
};

it("replaces a link whose email was tried, and tells the old address", async () => {
  const pat = await held();
  await sendHeldInvitations(t.db, inviter, {});
  await processOutbox(t.db, {
    [INVITE_BATCH_KIND]: sendInvitationBatch(unanswered),
  });
  expect(
    await changeMemberEmail(t.db, corrector, { memberId: pat.id, email: NEW }),
  ).toMatchObject({ ok: true, data: { invited: false } });
  // The link that may have arrived stops working.
  expect(await readInvitationLink(t.db, pat.token)).toEqual({
    state: "expired",
  });

  // The invitation that was waiting still goes, with a link of its own.
  expect(await stateOf(pat.invitationId)).toBe("going-out");
  expect(await deliver()).toMatchObject({ failed: 0 });
  const invitation = sent.filter((s) => s.kind === INVITE_EMAIL_KIND);
  expect(invitation.map((s) => s.to)).toEqual([NEW]);
  expect(
    await readInvitationLink(t.db, linkIn(invitation[0]!.text)),
  ).toMatchObject({ state: "open", email: NEW });
  expect(
    sent.filter((s) => s.kind === INVITATION_MOVED_KIND).map((s) => s.to),
  ).toEqual(["pat@example.test"]);
});

it("doesn't say it's going out when the same address is saved again after a bounce and nothing will go", async () => {
  const bounced = async (email: string) => {
    const person = await held(email);
    return {
      ...person,
      markAndSaveAgain: async () => {
        await t.db
          .update(members)
          .set({ emailBouncedAt: DECEMBER })
          .where(eq(members.id, person.id));
        await changeMemberEmail(t.db, corrector, {
          memberId: person.id,
          email,
        });
      },
    };
  };
  const late = await bounced("late@example.test");
  await sendAll();
  expect(sent.map((s) => s.to)).toEqual(["late@example.test"]);

  // Gone out and bounced: nothing is left to go, and its link is over.
  pinClock(new Date(DECEMBER.getTime() + 24 * 60 * 60 * 1000));
  await late.markAndSaveAgain();
  expect(await stateOf(late.invitationId)).toBe("expired");
  expect(await readInvitationLink(t.db, late.token)).toEqual({
    state: "expired",
  });
});

it("tells an old address once when it's moved, put back and moved again before it is sent", async () => {
  const pat = await held();
  await t.db.insert(emailSends).values({
    jobKey: "invite-email:first",
    address: "pat@example.test",
    kind: INVITE_EMAIL_KIND,
    sentAt: DECEMBER,
  });
  for (const email of ["wrong@example.test", "pat@example.test", NEW]) {
    await changeInvitationEmail(t.db, inviter, { memberId: pat.id, email });
  }
  await sendAll();
  expect(sent.map((s) => [s.kind, s.to]).sort()).toEqual([
    [INVITATION_MOVED_KIND, "pat@example.test"],
    [INVITE_EMAIL_KIND, NEW],
  ]);
});
