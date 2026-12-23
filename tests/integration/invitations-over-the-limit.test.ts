import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changeInvitationEmail,
  resendInvitation,
} from "@/server/actions/invitations.ts";
import { acceptInvitation } from "@/server/actions/onboarding.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  chapterSettings,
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
import { EMAIL_LIMIT_KIND, retryHeldEmails } from "@/server/email/limit.ts";
import { sendEmails } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import {
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  INVITE_EMAIL_KIND,
  invitationExpiry,
  listInvitations,
  newInvitationToken,
  readInvitationLink,
} from "@/server/invitations.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// A chapter's invitations when Gmail stops taking email partway: the rest go
// later by themselves, once each, every link works for 7 days from when its
// email went, and the list says at every moment which ones have gone.

const OPENS = new Date("2027-01-01T08:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PEOPLE = 60;
const KEEPS = { ...process.env };
const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
};

type Answer =
  | "takes it"
  | "over its limit"
  | "refuses it"
  | "answer lost"
  | "never answers";

let t: Awaited<ReturnType<typeof createTestDb>>;
let officer: { memberId: string };
/** What Gmail took: to whom, when, the link and the day it names. */
let went: { to: string; at: Date; token: string; until: string }[];
/** How Gmail answers the next email. */
let gmail: () => Answer;

beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  clearSwitchCache();
  pinClock(OPENS);
  t = await createTestDb();
  went = [];
  gmail = () => "takes it";
  await t.db.insert(chapterSettings).values([
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  await t.db
    .insert(featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  await saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "r",
      scopes: [],
    },
    env,
  );
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Ina", lastName: "Lee" })
    .returning();
  await t.db.insert(admins).values({ memberId: m!.id });
  officer = { memberId: m!.id };
});
afterEach(async () => {
  unpinClock();
  process.env = { ...KEEPS };
  clearSwitchCache();
  await t.close();
});

const refusal = (code: number, message: string, reason: string) =>
  Response.json(
    {
      error: {
        code,
        message,
        errors: [{ domain: "global", reason, message }],
      },
    },
    { status: code },
  );

async function google(input: unknown, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url.includes("/token"))
    return Response.json({ access_token: "a", expires_in: 3600 });
  if (!url.endsWith("/messages/send")) return Response.json({});
  const answer = gmail();
  if (answer === "never answers") return new Promise(() => {});
  if (answer === "refuses it")
    return refusal(400, "Invalid To header", "invalidArgument");
  if (answer === "over its limit")
    return refusal(
      429,
      "Too many requests: User-rate limit exceeded (Mail sending)",
      "rateLimitExceeded",
    );
  const { raw } = JSON.parse(String(init!.body)) as { raw: string };
  const text = Buffer.from(raw, "base64url")
    .toString()
    .replace(/=\r?\n/g, "");
  went.push({
    to: /^To: .*?([\w.-]+@example\.test)/m.exec(text)![1]!,
    at: now(),
    token: /\/invite\/([\w-]+)/.exec(text)?.[1] ?? "",
    until: /works until ([^.]+)\./.exec(text)?.[1] ?? "",
  });
  if (answer === "answer lost") throw new TypeError("fetch failed");
  return Response.json({ id: "sent" });
}

const deliver = () => {
  const send: typeof sendEmails = (input) =>
    sendEmails(input, {
      env,
      errors: { captureException: () => {} },
      sleep: async () => {},
      fetch: google as typeof fetch,
    });
  return processOutbox(t.db, {
    [INVITE_BATCH_KIND]: sendInvitationBatch(send),
    [INVITE_EMAIL_KIND]: sendInvitationEmail(send),
    [INVITATION_MOVED_KIND]: sendInvitationMovedEmail(send),
    [EMAIL_LIMIT_KIND]: retryHeldEmails,
    "bounce-check": async () => {},
  });
};

const address = (i: number) => `person-${i}@example.test`;

/** A chapter imported before the day, in the batches an import makes. */
async function imported(count = PEOPLE) {
  const batch: { invitationId: string; sendId: string; token: string }[] = [];
  for (let i = 0; i < count; i++) {
    const [m] = await t.db
      .insert(members)
      .values({ firstName: "Person", lastName: `${i}`, email: address(i) })
      .returning();
    const { token, tokenHash } = newInvitationToken();
    const [row] = await t.db
      .insert(invitations)
      .values({
        memberId: m!.id,
        tokenHash,
        sentAt: OPENS,
        expiresAt: invitationExpiry(OPENS),
      })
      .returning();
    batch.push({ invitationId: row!.id, sendId: randomUUID(), token });
  }
  for (let n = 0; n * INVITE_BATCH_SIZE < count; n++)
    await t.db.insert(outbox).values({
      key: `${INVITE_BATCH_KIND}:import:${n}`,
      kind: INVITE_BATCH_KIND,
      payload: {
        batchId: `import:${n}`,
        invitations: batch.slice(
          n * INVITE_BATCH_SIZE,
          (n + 1) * INVITE_BATCH_SIZE,
        ),
      },
    });
  return batch;
}

const listed = async (email: string) =>
  (await listInvitations(t.db)).find((i) => i.email === email)!;

/** Everyone whose email went is listed with its day; nobody else is. */
async function expectListRight() {
  const last = new Map(went.map((w) => [w.to, w.at]));
  for (const row of await listInvitations(t.db)) {
    const at = last.get(row.email!);
    expect(row.state, row.email!).toBe(at ? "waiting" : "going-out");
    if (!at) {
      // Due that day still, however often it's been tried.
      expect(row.sentAt).toEqual(OPENS);
      continue;
    }
    expect(row.sentAt).toEqual(at);
    expect(row.expiresAt).toEqual(new Date(at.getTime() + 7 * DAY));
  }
}

const dayName = (at: Date) =>
  at.toLocaleDateString("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric",
  });

/** Gmail takes this many more, then none. */
const takes = (count: number) => {
  let left = count;
  gmail = () => (left-- > 0 ? "takes it" : "over its limit");
};

const later = (ms: number) => pinClock(new Date(OPENS.getTime() + ms));

it("sends the rest once Gmail takes email again, each with 7 full days, and lists each rightly all along", async () => {
  await imported();
  await expectListRight();
  takes(35);
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(went).toHaveLength(35);
  await expectListRight();

  // Asked again all day, and refused.
  for (let hours = 1; hours <= 24; hours++) {
    later(hours * HOUR);
    expect(await deliver()).toMatchObject({ failed: 0 });
  }
  expect(went).toHaveLength(35);
  await expectListRight();

  gmail = () => "takes it";
  later(27 * HOUR);
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(went.map((w) => w.to).sort()).toEqual(
    Array.from({ length: PEOPLE }, (_, i) => address(i)).sort(),
  );
  await expectListRight();
  for (const w of went) {
    const ends = new Date(w.at.getTime() + 7 * DAY);
    expect(w.until).toBe(dayName(ends));
    pinClock(new Date(ends.getTime() - 1));
    expect(await readInvitationLink(t.db, w.token)).toMatchObject({
      state: "open",
      email: w.to,
    });
    pinClock(ends);
    expect(await readInvitationLink(t.db, w.token)).toEqual({
      state: "expired",
    });
  }
});

it("starts the days again after a try that failed", async () => {
  await imported(1);
  gmail = () => "refuses it";
  expect(await deliver()).toMatchObject({ failed: 1 });
  expect(await listed(address(0))).toMatchObject({ state: "going-out" });
  gmail = () => "takes it";
  later(2 * DAY);
  await deliver();
  await expectListRight();
});

it("opens a link whose email went but whose answer was lost, before and after it goes again", async () => {
  await imported(1);
  gmail = () => "answer lost";
  expect(await deliver()).toMatchObject({ failed: 1 });
  const first = went.at(-1)!;
  const open = { state: "open", email: address(0) };
  expect(await readInvitationLink(t.db, first.token)).toMatchObject(open);
  later(7 * DAY - 1);
  expect(await readInvitationLink(t.db, first.token)).toMatchObject(open);

  gmail = () => "takes it";
  await deliver();
  expect(went.at(-1)!.token).toBe(first.token);
  await expectListRight();
  // Never sooner than the day the first email named.
  pinClock(new Date(first.at.getTime() + 7 * DAY));
  expect(await readInvitationLink(t.db, first.token)).toMatchObject(open);
});

it("carries on after the app stopped partway, with nobody left out or emailed twice", async () => {
  await imported();
  let left = 30;
  let stopped = () => {};
  const stops = new Promise<void>((resolve) => (stopped = resolve));
  gmail = () => {
    if (left-- > 0) return "takes it";
    stopped();
    return "never answers";
  };
  void deliver();
  await stops;
  expect(went).toHaveLength(30);

  gmail = () => "takes it";
  later(DAY);
  await deliver();
  await deliver();
  expect(went.map((w) => w.to).sort()).toEqual(
    Array.from({ length: PEOPLE }, (_, i) => address(i)).sort(),
  );
  await expectListRight();
});

it("keeps the days an email named when only its record was lost", async () => {
  await imported(1);
  const [before] = await t.db.select().from(outbox);
  await deliver();
  // As if the app stopped between Gmail's answer and finishing the work.
  await t.db
    .update(outbox)
    .set({ doneAt: null, doneSteps: [], payload: before!.payload })
    .where(eq(outbox.id, before!.id));
  later(DAY);
  await deliver();
  expect(went).toHaveLength(1);
  await expectListRight();
});

describe("one that waited longer than a link works", () => {
  /** Two people Gmail had no room for, ten days on; `change` came meanwhile. */
  async function waited(
    change?: (first: Awaited<ReturnType<typeof listed>>) => Promise<unknown>,
  ) {
    const batch = await imported(2);
    gmail = () => "over its limit";
    await deliver();
    later(10 * DAY);
    const first = await listed(address(0));
    expect(first).toMatchObject({ state: "going-out" });
    await change?.(first);
    gmail = () => "takes it";
    await deliver();
    return { batch, to: went.map((w) => w.to).sort() };
  }

  it("still goes, with 7 full days", async () => {
    expect((await waited()).to).toEqual([address(0), address(1)]);
    await expectListRight();
  });

  it("doesn't go to someone who has joined with an earlier link", async () => {
    const { to } = await waited(async (first) => {
      // The link their first email had, whose answer was lost.
      const [row] = await t.db.select().from(outbox);
      const { invitations: links } = row!.payload as {
        invitations: { invitationId: string; token: string }[];
      };
      await t.db
        .update(invitations)
        .set({ expiresAt: new Date(now().getTime() + DAY) })
        .where(eq(invitations.id, first.id));
      expect(
        await acceptInvitation(
          t.db,
          { memberId: first.memberId },
          {
            token: links.find((l) => l.invitationId === first.id)!.token,
            password: "a-long-made-up-password",
          },
        ),
      ).toMatchObject({ ok: true });
    });
    expect(to).toEqual([address(1)]);
    expect((await listed(address(0))).state).toBe("accepted");
  });

  it("doesn't go to someone who has an account another way", async () => {
    const { to } = await waited(async (first) => {
      await t.db
        .insert(accounts)
        .values({ id: "made", name: "Person", email: address(0) });
      await t.db
        .update(members)
        .set({ accountId: "made" })
        .where(eq(members.id, first.memberId));
    });
    expect(to).toEqual([address(1)]);
  });

  it("doesn't go to someone removed from the chapter, and says so once they're back", async () => {
    const { to } = await waited(async (first) => {
      await t.db
        .update(members)
        .set({ removedAt: now() })
        .where(eq(members.id, first.memberId));
    });
    expect(to).toEqual([address(1)]);
    await t.db.update(members).set({ removedAt: null });
    const back = await listed(address(0));
    expect(back).toMatchObject({
      state: "not-sent",
      notSentReason: "removed",
    });
    await resendInvitation(t.db, officer, { invitationId: back.id });
    await deliver();
    expect(went.map((w) => w.to)).toEqual([address(1), address(0)]);
    await expectListRight();
  });

  it("goes only to the new address once it's corrected", async () => {
    const { to } = await waited(async (first) => {
      expect(
        await changeInvitationEmail(t.db, officer, {
          memberId: first.memberId,
          email: "corrected@example.test",
        }),
      ).toMatchObject({ ok: true });
    });
    expect(to).toEqual(["corrected@example.test", address(1)]);
    await expectListRight();
  });

  it("goes once, with its own link, when an officer asks for it again while it waits", async () => {
    const { to, batch } = await waited(async (first) => {
      const before = await t.db.select().from(outbox);
      for (let i = 0; i < 2; i++)
        expect(
          await resendInvitation(t.db, officer, { invitationId: first.id }),
        ).toMatchObject({ ok: true, data: { goingOut: true } });
      expect(await t.db.select().from(outbox)).toEqual(before);
      expect(await t.db.select().from(auditLog)).toEqual([]);
    });
    expect(to).toEqual([address(0), address(1)]);
    await expectListRight();
    expect(went.find((w) => w.to === address(0))!.token).toBe(batch[0]!.token);
  });

  it("goes once, with the newest link, when a newer invitation was made", async () => {
    const { to, batch } = await waited(async (first) => {
      // Saving the same address again makes a new one.
      expect(
        await changeInvitationEmail(t.db, officer, {
          memberId: first.memberId,
          email: address(0),
        }),
      ).toMatchObject({ ok: true });
    });
    expect(to).toEqual([address(0), address(1)]);
    await expectListRight();
    const { token } = went.find((w) => w.to === address(0))!;
    expect(token).not.toBe(batch[0]!.token);
    expect(await readInvitationLink(t.db, token)).toMatchObject({
      state: "open",
    });
  });

  it("isn't sent once it's 30 days late, until an officer asks for it", async () => {
    await imported(2);
    gmail = () => "over its limit";
    await deliver();
    later(30 * DAY - 1);
    await deliver();
    expect(await listed(address(0))).toMatchObject({ state: "going-out" });
    later(30 * DAY);
    await deliver();
    gmail = () => "takes it";
    await deliver();
    expect(went).toEqual([]);
    const late = await listed(address(0));
    expect(late).toMatchObject({
      state: "not-sent",
      notSentReason: "too-late",
      sentAt: OPENS,
    });

    later(30 * DAY + 3 * HOUR);
    await resendInvitation(t.db, officer, { invitationId: late.id });
    await deliver();
    expect(went.map((w) => w.to)).toEqual([address(0)]);
    expect(await listed(address(0))).toMatchObject({ state: "waiting" });
  });

  it("goes again at 30 days when it may have reached them, so their link goes on working", async () => {
    await imported(1);
    gmail = () => "over its limit";
    await deliver();
    later(29 * DAY);
    gmail = () => "answer lost";
    await deliver();
    const { token } = went[0]!;
    later(31 * DAY);
    gmail = () => "over its limit";
    await deliver();
    // Refused for the limit, which says nothing of the try before.
    later(31 * DAY + 3 * HOUR);
    await deliver();
    expect(await readInvitationLink(t.db, token)).toMatchObject({
      state: "open",
    });
    expect(await listed(address(0))).toMatchObject({ state: "going-out" });
  });

  it("ends the link of an address that may have got it, once it's corrected", async () => {
    await imported(1);
    gmail = () => "answer lost";
    await deliver();
    const { token } = went[0]!;
    gmail = () => "over its limit";
    later(HOUR);
    await deliver();
    const { memberId } = await listed(address(0));
    await changeInvitationEmail(t.db, officer, {
      memberId,
      email: "corrected@example.test",
    });
    expect(await readInvitationLink(t.db, token)).toEqual({ state: "expired" });
    gmail = () => "takes it";
    later(4 * HOUR);
    await deliver();
    // The old address is told, and the new one gets its own link.
    expect(
      went
        .slice(1)
        .map((w) => w.to)
        .sort(),
    ).toEqual(["corrected@example.test", address(0)]);
    expect(went.filter((w) => w.token === token)).toHaveLength(1);
  });
});

describe("sending one again", () => {
  const LIMIT = {
    ok: false,
    fieldErrors: {
      today: [
        "Today's limit for resending this invitation is reached. Try again tomorrow.",
      ],
    },
  };
  /** Two people whose invitations went, and ways to send the first's again. */
  async function sent() {
    await imported(2);
    await deliver();
    const first = await listed(address(0));
    return {
      second: await listed(address(1)),
      resend: (id = first.id) =>
        resendInvitation(t.db, officer, { invitationId: id }),
      save: (email: string) =>
        changeInvitationEmail(t.db, officer, {
          memberId: first.memberId,
          email,
        }),
    };
  }

  it("works 5 times a day for each invitation", async () => {
    const { resend, second } = await sent();
    for (let i = 0; i < 5; i++) {
      expect(await resend()).toMatchObject({ ok: true });
      await deliver();
    }
    expect(went).toHaveLength(7);
    const link = went.at(-1)!.token;
    expect(await resend()).toMatchObject(LIMIT);
    await deliver();
    expect(went).toHaveLength(7);
    // The last one sent still works, and so does sending somebody else's.
    expect(await readInvitationLink(t.db, link)).toMatchObject({
      state: "open",
    });
    expect(await resend(second.id)).toMatchObject({ ok: true });
    later(DAY);
    expect(await resend()).toMatchObject({ ok: true });
  });

  it("counts saving the same address again, and not a corrected one", async () => {
    const { resend, save } = await sent();
    for (let i = 0; i < 5; i++) {
      expect(await save(address(0))).toMatchObject({ ok: true });
      await deliver();
    }
    expect(await save(address(0))).toMatchObject(LIMIT);
    expect(await resend()).toMatchObject(LIMIT);
    // It bounced, and the address is put right.
    await t.db
      .update(members)
      .set({ emailBouncedAt: now() })
      .where(eq(members.email, address(0)));
    expect(await save("corrected@example.test")).toMatchObject({ ok: true });
    await deliver();
    expect(went.at(-1)!.to).toBe("corrected@example.test");
  });

  it("doesn't count one that's still going out", async () => {
    await imported(1);
    gmail = () => "over its limit";
    await deliver();
    const { id: invitationId } = await listed(address(0));
    for (let i = 0; i < 7; i++)
      expect(
        await resendInvitation(t.db, officer, { invitationId }),
      ).toMatchObject({ ok: true, data: { goingOut: true } });
  });
});

it("lists one sent again after it went as not gone until the new one goes", async () => {
  await imported(1);
  await deliver();
  const [first] = went;
  gmail = () => "over its limit";
  await resendInvitation(t.db, officer, {
    invitationId: (await listed(address(0))).id,
  });
  await deliver();
  expect(await listed(address(0))).toMatchObject({ state: "going-out" });
  expect(await readInvitationLink(t.db, first!.token)).toEqual({
    state: "expired",
  });
});

it("lists one whose tries are used up as not sent, and sends it again when asked", async () => {
  await imported(2);
  gmail = () => (went.length < 1 ? "takes it" : "refuses it");
  for (let i = 0; i < 12; i++) {
    later(i * DAY);
    await deliver();
  }
  const refused = await listed(address(1));
  expect(refused).toMatchObject({ state: "not-sent", notSentReason: null });
  gmail = () => "takes it";
  await resendInvitation(t.db, officer, { invitationId: refused.id });
  await deliver();
  expect(went.map((w) => w.to)).toEqual([address(0), address(1)]);
});
