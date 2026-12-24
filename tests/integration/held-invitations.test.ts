import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changeInvitationEmail,
  resendInvitation,
} from "@/server/actions/invitations.ts";
import { updateMembers } from "@/server/actions/member-update.ts";
import { changeMemberEmail, restoreMember } from "@/server/actions/members.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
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
  openInvitations,
  sendInvitationBatch,
  sendInvitationEmail,
} from "@/server/email/invite.ts";
import type { sendEmails } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  INVITATIONS_OPEN_KIND,
  INVITE_BATCH_KIND,
  INVITE_EMAIL_KIND,
  INVITE_BATCH_SIZE,
  invitationExpiry,
  listInvitations,
  moveHeldInvitations,
  newInvitationToken,
  queueInvitationEmail,
  readInvitationLink,
} from "@/server/invitations.ts";
import { processOutbox, queueSideEffect } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// Invitations an import holds until HQ opens, through to the email on the day:
// one that's due always goes out to the address on the record then, with a
// link that works, and one that couldn't shows as not sent.

const DECEMBER = new Date("2026-12-22T20:00:00Z");
const OPENS = new Date("2027-01-01T08:00:00Z");
const KEEPS = { ...process.env };

let t: Awaited<ReturnType<typeof createTestDb>>;
let sent: { to: string; kind: string; text: string }[];
/** Can send invitations, and can't: both may correct an address. */
let inviter: { memberId: string };
let corrector: { memberId: string };

beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  // Only production holds an import's invitations.
  process.env.VERCEL_ENV = "production";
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

/** Someone imported in December, whose invitation waits for the day. */
async function held(email: string | null = "pat@example.test") {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Reed", email })
    .returning();
  const { token, tokenHash } = newInvitationToken();
  const [invitation] = await t.db
    .insert(invitations)
    .values({
      memberId: m!.id,
      tokenHash,
      sentAt: OPENS,
      expiresAt: invitationExpiry(OPENS),
    })
    .returning();
  if (email) await queueInvitationEmail(t.db, invitation!.id, token);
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
    [INVITATIONS_OPEN_KIND]: openInvitations(),
  });

/** Nothing goes out before the day; then everything due does. */
async function openHq() {
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(sent).toEqual([]);
  pinClock(OPENS);
  expect(await deliver()).toMatchObject({ failed: 0 });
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
  it("gets the held invitation on the day, with a link that works", async () => {
    const pat = await held();
    expect(await correct(inviter, pat.id)).toBe(true);
    await openHq();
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
    await openHq();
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
  // The import's own row, in place of the single ones.
  await t.db.delete(outbox);
  await queueSideEffect(t.db, {
    key: `${INVITE_BATCH_KIND}:x:0`,
    kind: INVITE_BATCH_KIND,
    payload: {
      batchId: "x:0",
      invitations: people.map((p) => ({
        invitationId: p.invitationId,
        sendId: randomUUID(),
        token: p.token,
      })),
    },
  });
  pinClock(OPENS);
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

it("shows one that couldn't go out as not sent, until it's sent again", async () => {
  // Removed on the day and restored later.
  const removed = await held("removed@example.test");
  await t.db
    .update(members)
    .set({ removedAt: DECEMBER })
    .where(eq(members.id, removed.id));
  // Bouncing on the day, and the mark cleared later.
  const bouncing = await held("bouncing@example.test");
  await t.db
    .update(members)
    .set({ emailBouncedAt: DECEMBER })
    .where(eq(members.id, bouncing.id));
  // Imported without an address, and given one by someone who can't invite.
  const added = await held(null);
  expect(
    await changeMemberEmail(t.db, corrector, {
      memberId: added.id,
      email: "added@example.test",
    }),
  ).toMatchObject({ ok: true, data: { invited: false } });
  expect(await stateOf(added.invitationId)).toBe("not-sent");
  // Changing the chapter's time zone moves held ones, not these.
  await moveHeldInvitations(t.db, OPENS);
  expect(await stateOf(added.invitationId)).toBe("not-sent");

  await openHq();
  expect(sent).toEqual([]);
  await restoreMember(t.db, corrector, { memberId: removed.id });
  await changeMemberEmail(t.db, corrector, {
    memberId: bouncing.id,
    email: "bouncing@example.test",
  });
  for (const p of [removed, bouncing, added]) {
    expect(await stateOf(p.invitationId)).toBe("not-sent");
    expect(
      await resendInvitation(t.db, inviter, { invitationId: p.invitationId }),
    ).toMatchObject({ ok: true });
    expect(await stateOf(p.invitationId)).toBe("going-out");
  }
  await deliver();
  expect(sent.map((s) => s.to).sort()).toEqual([
    "added@example.test",
    "bouncing@example.test",
    "removed@example.test",
  ]);
});

it("still sends one a week late, and shows one a month late as not sent", async () => {
  const pat = await held();
  pinClock(new Date(OPENS.getTime() + 8 * 24 * 60 * 60 * 1000));
  await deliver();
  expect(sent.map((s) => s.to)).toEqual(["pat@example.test"]);
  expect(await stateOf(pat.invitationId)).toBe("waiting");

  sent = [];
  const sam = await held("sam@example.test");
  pinClock(new Date(OPENS.getTime() + 30 * 24 * 60 * 60 * 1000));
  await deliver();
  expect(sent).toEqual([]);
  expect(await stateOf(sam.invitationId)).toBe("not-sent");
});

it("tells an old address nothing when it's put back before the day", async () => {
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
  await openHq();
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
  await openHq();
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
  pinClock(OPENS);
  await processOutbox(t.db, {
    [INVITE_EMAIL_KIND]: sendInvitationEmail(unanswered),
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
  // Still held: it goes on the day.
  const early = await bounced("early@example.test");
  await early.markAndSaveAgain();
  expect(await stateOf(early.invitationId)).toBe("going-out");
  const late = await bounced("late@example.test");
  await openHq();
  expect(sent.map((s) => s.to).sort()).toEqual([
    "early@example.test",
    "late@example.test",
  ]);

  // Gone out and bounced: nothing is left to go, and its link is over.
  pinClock(new Date(OPENS.getTime() + 24 * 60 * 60 * 1000));
  await late.markAndSaveAgain();
  expect(await stateOf(late.invitationId)).toBe("expired");
  expect(await readInvitationLink(t.db, late.token)).toEqual({
    state: "expired",
  });
});

it("tells an old address once when it's moved, put back and moved again before the day", async () => {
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
  await openHq();
  expect(sent.map((s) => [s.kind, s.to]).sort()).toEqual([
    [INVITATION_MOVED_KIND, "pat@example.test"],
    [INVITE_EMAIL_KIND, NEW],
  ]);
});

const reasonOf = async (invitationId: string) =>
  (await listInvitations(t.db)).find((i) => i.id === invitationId)
    ?.notSentReason;

it("remembers why an invitation wasn't sent, until it's sent again", async () => {
  const set = (id: string, to: Partial<typeof members.$inferInsert>) =>
    t.db.update(members).set(to).where(eq(members.id, id));
  const gone = await held("gone@example.test");
  const bouncing = await held("bouncing@example.test");
  const noEmail = await held("none@example.test");
  const moved = await held("moved@example.test");
  await set(gone.id, { removedAt: DECEMBER });
  await set(bouncing.id, { emailBouncedAt: DECEMBER });
  await set(noEmail.id, { email: null });
  pinClock(OPENS);
  expect(await deliver()).toMatchObject({ failed: 0 });

  await set(gone.id, { removedAt: null });
  await set(bouncing.id, { emailBouncedAt: null });
  await set(noEmail.id, { email: "none@example.test" });
  await changeMemberEmail(t.db, corrector, { memberId: moved.id, email: NEW });
  const all = {
    removed: gone,
    bouncing,
    "no-email": noEmail,
    "email-changed": moved,
  };
  for (const [reason, { invitationId }] of Object.entries(all)) {
    expect(await stateOf(invitationId)).toBe("not-sent");
    expect(await reasonOf(invitationId)).toBe(reason);
  }

  // Only the one whose link had gone out tells the old address.
  sent = [];
  await deliver();
  expect(sent.map((s) => [s.kind, s.to])).toEqual([
    [INVITATION_MOVED_KIND, "moved@example.test"],
  ]);

  // Correcting one that never went keeps why, and nobody is told it moved.
  sent = [];
  await changeMemberEmail(t.db, corrector, {
    memberId: gone.id,
    email: "gone.lee@example.test",
  });
  expect(await reasonOf(gone.invitationId)).toBe("removed");
  await resendInvitation(t.db, inviter, { invitationId: gone.invitationId });
  await deliver();
  expect(sent.map((s) => [s.kind, s.to])).toEqual([
    [INVITE_EMAIL_KIND, "gone.lee@example.test"],
  ]);
  expect(await stateOf(gone.invitationId)).toBe("waiting");
  expect(await reasonOf(gone.invitationId)).toBeNull();
});

it("gives no reason for a first address added before the day, and still holds a resend", async () => {
  const pat = await held(null);
  await changeMemberEmail(t.db, corrector, { memberId: pat.id, email: NEW });
  expect(await stateOf(pat.invitationId)).toBe("not-sent");
  expect(await reasonOf(pat.invitationId)).toBeNull();
  await resendInvitation(t.db, inviter, { invitationId: pat.invitationId });
  await openHq();
  expect(sent.map((s) => s.to)).toEqual([NEW]);
});

it("answers when a held invitation goes out", async () => {
  const pat = await held();
  const heldUntil = { at: OPENS.toISOString(), timeZone: expect.any(String) };
  const again = { invitationId: pat.invitationId };
  // It goes by itself, so another isn't made.
  expect(await resendInvitation(t.db, inviter, again)).toMatchObject({
    data: { heldUntil: null, goingOut: true },
  });
  expect(
    await changeInvitationEmail(t.db, inviter, {
      memberId: pat.id,
      email: NEW,
    }),
  ).toMatchObject({ data: { heldUntil } });
  expect(
    await saveMemberRows(t.db, inviter, [
      { memberId: pat.id, email: "pat@example.test" },
    ]),
  ).toMatchObject({
    invited: ["pat@example.test"],
    held: { "pat@example.test": heldUntil },
  });
  await openHq();
  expect(await resendInvitation(t.db, inviter, again)).toMatchObject({
    data: { heldUntil: null, goingOut: false },
  });
});
