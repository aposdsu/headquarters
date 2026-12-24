// Invitations an import holds until HQ opens on January 1: each one that's due
// goes out once, to the address on the record then, with a link that works, and
// one that couldn't go out shows as not sent until it's sent again.
//
// The invitations are made by importing people in December, in production, and
// sent by HQ's own jobs to a made-up Gmail.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importPeople } from "@/server/actions/import-people.ts";
import {
  changeInvitationEmail,
  resendInvitation,
} from "@/server/actions/invitations.ts";
import { updateMembers } from "@/server/actions/member-update.ts";
import {
  changeMemberEmail,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  chapterSettings,
  emailSends,
  featureSwitchAudience,
  featureSwitches,
  members,
  outbox,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { listInvitations, readInvitationLink } from "@/server/invitations.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";
import { createFakeGoogle } from "./fake-google.ts";

const DECEMBER = new Date("2026-12-22T20:00:00Z");
const OPENS = new Date("2027-01-01T08:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const APP_URL = "https://hq.example.test";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const OLD = "pat@example.test";
const NEW = "pat.new@example.test";
const INVITE = "Join";
const MOVED = "going to a new address";
const KEEPS = { ...process.env };

type Actor = { memberId: string };

let t: Awaited<ReturnType<typeof createTestDb>>;
let google: ReturnType<typeof createFakeGoogle>;
let typeId: string;
/** Can send invitations, and has them switched off: both may edit members. */
let inviter: Actor;
let corrector: Actor;

beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  Object.assign(process.env, {
    BETTER_AUTH_URL: APP_URL,
    // Only production holds an import's invitations.
    VERCEL_ENV: "production",
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  });
  clearSwitchCache();
  pinClock(DECEMBER);
  t = await createTestDb();
  google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m-1", threadId: "t-1" } });
  vi.stubGlobal("fetch", google.fetch);

  inviter = await admin("Ina");
  corrector = await admin("Cory");
  await t.db.insert(featureSwitches).values([
    { name: "invitations", state: "some" },
    { name: "roster", state: "everyone" },
    { name: "remove-members", state: "everyone" },
  ]);
  await t.db
    .insert(featureSwitchAudience)
    .values({ switchName: "invitations", memberId: inviter.memberId });
  await t.db.insert(chapterSettings).values([
    { name: "timeZone", value: "America/Los_Angeles" },
    { name: "sendingEmail", value: "notifications@example.test" },
  ]);
  await saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    process.env,
  );
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives", sortOrder: 50 })
    .returning();
  typeId = type!.id;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  unpinClock();
  process.env = { ...KEEPS };
  clearSwitchCache();
  await t.close();
});

async function admin(firstName: string): Promise<Actor> {
  const [m] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee" })
    .returning();
  await t.db.insert(admins).values({ memberId: m!.id });
  return { memberId: m!.id };
}

/** Pat, imported in December, whose invitation waits for the day. */
async function imported(email = OLD) {
  const result = await importPeople(t.db, inviter, {
    id: randomUUID(),
    accountTypeId: typeId,
    rows: [{ id: randomUUID(), name: "Pat Reed", email }],
  });
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  return (await invitation()).memberId;
}

async function invitation() {
  const [row] = await listInvitations(t.db);
  return row!;
}
const state = async () => (await invitation()).state as string;

const deliver = () => processOutbox(t.db, handlers);
/** Delivers what's due at a moment. */
async function deliverAt(at: Date) {
  pinClock(at);
  await deliver();
}

/** What Gmail was asked to send, oldest first. */
function mails() {
  return google.calls.filter((c) => c.url === SEND).map((c) => read(c.body!));
}
/** One message, from what Gmail was handed. */
function read(body: string) {
  const raw = Buffer.from(
    (JSON.parse(body) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const plain = Buffer.from(
    raw
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/g, (_, h) =>
        String.fromCharCode(parseInt(h, 16)),
      ),
    "latin1",
  ).toString("utf8");
  return {
    to: /^To: .*?([^\s<>"]+@[^\s<>"]+)/m.exec(raw)![1]!,
    subject: /^Subject: (.*)$/m.exec(raw)![1]!,
    token: /\/invite\/([A-Za-z0-9_-]+)/.exec(plain)?.[1],
    text: plain.replace(/\s+/g, " "),
  };
}

/** Delivers what's due while Gmail never answers; returns what it was handed. */
async function deliverUnanswered(at: Date) {
  const handed: string[] = [];
  vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== SEND) return google.fetch(input, init);
    handed.push(init!.body as string);
    return Promise.reject(new TypeError("fetch failed"));
  }) as typeof fetch);
  await deliverAt(at);
  vi.stubGlobal("fetch", google.fetch);
  return handed.map(read);
}
const invitationsSent = () => mails().filter((m) => m.subject.includes(INVITE));
const noticesSent = () => mails().filter((m) => m.subject.includes(MOVED));

/** The last invitation went to this address, and its link opens. */
async function expectWorkingLink(address: string) {
  const last = invitationsSent().at(-1)!;
  expect(last.to).toBe(address);
  expect(await readInvitationLink(t.db, last.token!)).toMatchObject({
    state: "open",
    email: address,
  });
}

const correct = {
  "the invitation list": async (by: Actor, memberId: string, email: string) =>
    (await changeInvitationEmail(t.db, by, { memberId, email })).ok,
  "a profile": async (by: Actor, memberId: string, email: string) =>
    (await changeMemberEmail(t.db, by, { memberId, email })).ok,
  "the Membership table": async (by: Actor, memberId: string, email: string) =>
    (await saveMemberRows(t.db, by, [{ memberId, email }]))!.saved.length === 1,
  "an imported member list": async (
    by: Actor,
    memberId: string,
    email: string,
  ) =>
    (
      await updateMembers(t.db, by, {
        id: randomUUID(),
        columns: ["HQ ID", "Email"],
        rows: [[memberId, email]],
      })
    ).ok,
};
// These two are part of invitations, so they're off where invitations are.
const PART_OF_INVITATIONS = ["the invitation list", "an imported member list"];

describe("An address corrected before opening day", () => {
  for (const [where, change] of Object.entries(correct)) {
    for (const on of [true, false]) {
      const how = on ? "on" : "off";
      it(`Confirm one corrected from ${where}, with invitations ${how} for that officer, gets exactly one invitation on the day, at the address on the record, with a link that works`, async () => {
        const pat = await imported();
        const saved = on || !PART_OF_INVITATIONS.includes(where);
        expect(await change(on ? inviter : corrector, pat, NEW)).toBe(saved);
        await deliver();
        expect(mails()).toHaveLength(0);

        await deliverAt(OPENS);
        await deliver();
        await deliverAt(new Date(OPENS.getTime() + DAY));
        expect(invitationsSent()).toHaveLength(1);
        await expectWorkingLink(saved ? NEW : OLD);
        expect(await state()).toBe("waiting");
      });
    }
  }
});

describe("Sending an invitation that's held for opening day", () => {
  const HELD = { at: OPENS.toISOString(), timeZone: "America/Los_Angeles" };
  const ways = {
    "sending it again": async () =>
      resendInvitation(t.db, inviter, {
        invitationId: (await invitation()).id,
      }),
    "changing its email on the list": async (memberId: string) =>
      changeInvitationEmail(t.db, inviter, { memberId, email: NEW }),
  };

  it("Confirm changing its email on the list before the day answers when it goes out, and nothing goes before then", async () => {
    const pat = await imported();
    expect(await ways["changing its email on the list"](pat)).toMatchObject({
      ok: true,
      data: { heldUntil: HELD },
    });
    await deliver();
    expect(mails()).toHaveLength(0);

    await deliverAt(OPENS);
    expect(invitationsSent()).toHaveLength(1);
  });

  it("Confirm sending it again before the day changes nothing and answers that it's going out", async () => {
    await imported();
    const before = await invitation();
    const queued = (await t.db.select().from(outbox)).length;

    expect(await ways["sending it again"]()).toMatchObject({
      ok: true,
      data: { goingOut: true },
    });

    expect(await invitation()).toEqual(before);
    expect(await t.db.select().from(outbox)).toHaveLength(queued);
    await deliver();
    expect(mails()).toHaveLength(0);
    await deliverAt(OPENS);
    expect(invitationsSent()).toHaveLength(1);
  });

  for (const [how, send] of Object.entries(ways)) {
    it(`Confirm ${how} once HQ has opened answers that nothing is held`, async () => {
      const pat = await imported();
      await deliverAt(OPENS);
      expect(await send(pat)).toMatchObject({
        ok: true,
        data: { heldUntil: null },
      });
      await deliver();
      expect(invitationsSent()).toHaveLength(2);
    });
  }
});

describe("Saving an email in the Membership table", () => {
  const save = async (memberId: string) =>
    (await saveMemberRows(t.db, inviter, [{ memberId, email: NEW }]))!;

  it("Confirm before opening day the answer says when the new address's invitation goes out", async () => {
    const pat = await imported();
    expect(await save(pat)).toMatchObject({
      invited: [NEW],
      held: {
        [NEW]: { at: OPENS.toISOString(), timeZone: "America/Los_Angeles" },
      },
    });
    await deliver();
    expect(mails()).toHaveLength(0);
  });

  it("Confirm once HQ has opened the answer holds nothing back", async () => {
    const pat = await imported();
    await deliverAt(OPENS);
    const result = await save(pat);
    expect(result).toMatchObject({ invited: [NEW] });
    expect((result as { held?: object }).held ?? {}).toEqual({});
  });
});

describe("An invitation that couldn't go out", () => {
  /** It shows as not sent, and Resend sends it. */
  async function sentByResend(address: string) {
    expect(await state()).toBe("not-sent");
    const before = invitationsSent().length;
    const { id } = await invitation();
    expect(
      await resendInvitation(t.db, inviter, { invitationId: id }),
    ).toMatchObject({ ok: true });
    expect(await state()).toBe("going-out");
    await deliver();
    expect(await state()).toBe("waiting");
    expect(invitationsSent()).toHaveLength(before + 1);
    await expectWorkingLink(address);
  }

  it("Confirm one for someone removed on the day shows as not sent once they're restored, and Resend sends it", async () => {
    const pat = await imported();
    await removeMember(t.db, corrector, { memberId: pat });
    await deliverAt(OPENS);
    await restoreMember(t.db, corrector, { memberId: pat });
    await deliver();
    expect(invitationsSent()).toHaveLength(0);
    await sentByResend(OLD);
  });

  it("Confirm one whose address was bouncing on the day shows as not sent once the mark is cleared, and Resend sends it", async () => {
    const pat = await imported();
    await t.db
      .update(members)
      .set({ emailBouncedAt: DECEMBER })
      .where(eq(members.id, pat));
    await deliverAt(OPENS);
    expect(invitationsSent()).toHaveLength(0);
    await changeMemberEmail(t.db, corrector, { memberId: pat, email: OLD });
    await deliver();
    expect(invitationsSent()).toHaveLength(0);
    await sentByResend(OLD);
  });

  it("Confirm one that waited more than 7 days is still sent, with a full 7 days from then", async () => {
    await imported();
    const late = new Date(OPENS.getTime() + 8 * DAY);

    await deliverAt(late);

    expect(invitationsSent()).toHaveLength(1);
    expect(await invitation()).toMatchObject({
      state: "waiting",
      sentAt: late,
      expiresAt: new Date(late.getTime() + 7 * DAY),
    });
    const { token } = invitationsSent()[0]!;
    expect((await readInvitationLink(t.db, token!)).state).toBe("open");
  });

  it("Confirm one still waiting 30 days after its day shows as not sent, and Resend sends it", async () => {
    await imported();
    await deliverAt(new Date(OPENS.getTime() + 30 * DAY));
    expect(invitationsSent()).toHaveLength(0);
    expect(await invitation()).toMatchObject({ notSentReason: "too-late" });
    await sentByResend(OLD);
  });

  it("Confirm correcting an address after the link went out, by an officer without invitations, shows it as not sent, and Resend sends it", async () => {
    const pat = await imported();
    await deliverAt(OPENS);
    const first = invitationsSent()[0]!.token!;

    expect(await correct["a profile"](corrector, pat, NEW)).toBe(true);
    await deliver();
    expect((await readInvitationLink(t.db, first)).state).toBe("expired");
    expect(invitationsSent()).toHaveLength(1);
    await sentByResend(NEW);
  });

  it("Confirm adding the first address, by an officer without invitations, shows it as not sent, and Resend sends it", async () => {
    const pat = await imported("");
    expect(await correct["a profile"](corrector, pat, NEW)).toBe(true);
    await deliverAt(OPENS);
    expect(invitationsSent()).toHaveLength(0);
    await sentByResend(NEW);
  });
});

describe("The old address of an invitation moved before opening day", () => {
  /** An earlier invitation did reach the old address. */
  const reached = () =>
    t.db.insert(emailSends).values({
      jobKey: "invite-email:earlier",
      address: OLD,
      kind: "invite-email",
      sentAt: DECEMBER,
    });

  it("Confirm an address moved and put back gets its invitation on the day and no notice", async () => {
    const pat = await imported();
    await reached();
    for (const email of [NEW, OLD]) {
      expect(await correct["the invitation list"](inviter, pat, email)).toBe(
        true,
      );
    }
    await deliverAt(OPENS);
    expect(noticesSent()).toHaveLength(0);
    expect(invitationsSent()).toHaveLength(1);
    await expectWorkingLink(OLD);
  });

  it("Confirm an address moved, put back and moved again is told once", async () => {
    const pat = await imported();
    await reached();
    for (const email of ["wrong@example.test", OLD, NEW]) {
      expect(await correct["the invitation list"](inviter, pat, email)).toBe(
        true,
      );
    }
    await deliverAt(OPENS);
    expect(noticesSent().map((m) => m.to)).toEqual([OLD]);
    expect(invitationsSent()).toHaveLength(1);
    await expectWorkingLink(NEW);
  });

  it("Confirm an address moved twice is told once, naming where the invitation goes in the end", async () => {
    const pat = await imported();
    await reached();
    for (const email of ["wrong@example.test", "last@example.test"]) {
      expect(await correct["the invitation list"](inviter, pat, email)).toBe(
        true,
      );
    }
    await deliverAt(OPENS);
    expect(noticesSent().map((m) => m.to)).toEqual([OLD]);
    expect(noticesSent()[0]!.text).toMatch(/ to l•+@example\.test/);
    expect(invitationsSent()).toHaveLength(1);
    await expectWorkingLink("last@example.test");
  });
});

describe("An invitation whose sending was tried", () => {
  it("Confirm correcting its address, by an officer without invitations, stops the old link, sends the waiting invitation to the new address and tells the old one", async () => {
    const pat = await imported();
    const [tried] = await deliverUnanswered(OPENS);
    expect(tried!.to).toBe(OLD);

    expect(await correct["a profile"](corrector, pat, NEW)).toBe(true);
    expect((await readInvitationLink(t.db, tried!.token!)).state).toBe(
      "expired",
    );
    expect(await state()).toBe("going-out");

    await deliverAt(new Date(OPENS.getTime() + DAY));
    expect(await state()).toBe("waiting");
    expect(invitationsSent()).toHaveLength(1);
    await expectWorkingLink(NEW);
    expect(noticesSent().map((m) => m.to)).toEqual([OLD]);
  });
});

describe("The same address saved again after a bounce, by an officer without invitations", () => {
  const bounceAndSaveAgain = async (memberId: string) => {
    await t.db
      .update(members)
      .set({ emailBouncedAt: DECEMBER })
      .where(eq(members.id, memberId));
    expect(await correct["a profile"](corrector, memberId, OLD)).toBe(true);
  };

  it("Confirm one still waiting for the day stays Going out and goes", async () => {
    const pat = await imported();
    await bounceAndSaveAgain(pat);
    expect(await state()).toBe("going-out");

    await deliverAt(OPENS);
    expect(await state()).toBe("waiting");
    expect(invitationsSent()).toHaveLength(1);
    await expectWorkingLink(OLD);
  });

  it("Confirm one that had gone out, with nothing left to send, shows as expired, and Resend sends it", async () => {
    const pat = await imported();
    await deliverAt(OPENS);
    pinClock(new Date(OPENS.getTime() + DAY));
    await bounceAndSaveAgain(pat);
    expect(await state()).toBe("expired");
    await deliver();
    expect(invitationsSent()).toHaveLength(1);

    const { id } = await invitation();
    expect(
      await resendInvitation(t.db, inviter, { invitationId: id }),
    ).toMatchObject({ ok: true });
    await deliver();
    expect(await state()).toBe("waiting");
    expect(invitationsSent()).toHaveLength(2);
    await expectWorkingLink(OLD);
  });
});
