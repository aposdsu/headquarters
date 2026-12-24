import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change.ts";
import { changeInvitationEmail } from "@/server/actions/invitations.ts";
import {
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/member-update.ts";
import {
  changeMemberEmail,
  forcePasswordReset,
} from "@/server/actions/members.ts";
import { createAccount } from "@/server/accounts.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  featureSwitches,
  invitations,
  members,
  outbox,
  rateLimits,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// How many changes of sign-in email and password resets officers can make in
// a day: each their own, and all of them together.

const SAVED = ["APP_SWITCHES", "VERCEL_ENV", "BETTER_AUTH_SECRET"] as const;
const saved: Record<string, string | undefined> = {};
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PASSWORD = "a-long-made-up-password";

const EMAILS = {
  each: "You've reached today's limit for changing sign-in emails. Try again tomorrow, or ask another officer.",
  all: "Officers have reached today's limit for changing sign-in emails. Try again tomorrow.",
};
const RESETS = {
  each: "You've reached today's limit for resetting passwords. Try again tomorrow, or ask another officer.",
  all: "Officers have reached today's limit for resetting passwords. Members can still set a new one with Forgot password.",
};
type Work = "sign-in-emails" | "password-resets";

let t: Awaited<ReturnType<typeof createTestDb>>;
let hash: string;
let officer: { memberId: string };
let other: { memberId: string };

beforeEach(async () => {
  for (const key of SAVED) saved[key] = process.env[key];
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(featureSwitches).values([
    { name: "force-password-reset", state: "everyone" },
    { name: "invitations", state: "everyone" },
  ]);
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const { id } = await createAccount(t.db, {
    email: "hash@example.test",
    password: PASSWORD,
    name: "Hash",
  });
  const [method] = await t.db
    .select()
    .from(signInMethods)
    .where(eq(signInMethods.userId, id));
  hash = method!.password!;
  officer = { memberId: await person("officer", true) };
  other = { memberId: await person("other", true) };
});
afterEach(async () => {
  for (const key of SAVED) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  unpinClock();
  clearSwitchCache();
  await t.close();
});

const address = (name: string) => `${name}@example.test`;

/** A member who signs in; an admin, who has every permission, when asked. */
async function person(name: string, admin = false): Promise<string> {
  const accountId = randomUUID();
  await t.db
    .insert(accounts)
    .values({ id: accountId, name, email: address(name) });
  await t.db.insert(signInMethods).values({
    id: randomUUID(),
    accountId,
    providerId: "credential",
    userId: accountId,
    password: hash,
    createdAt: now(),
    updatedAt: now(),
  });
  const [m] = await t.db
    .insert(members)
    .values({
      firstName: name,
      lastName: "Lee",
      email: address(name),
      accountId,
    })
    .returning();
  if (admin) await t.db.insert(admins).values({ memberId: m!.id });
  return m!.id;
}

/** Someone invited who hasn't joined; their email went out yesterday. */
async function invited(name: string, sentAt = new Date(now().getTime() - DAY)) {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: name, lastName: "Lee", email: address(name) })
    .returning();
  await t.db.insert(invitations).values({
    memberId: m!.id,
    tokenHash: `hash-${name}`,
    sentAt,
    expiresAt: new Date(sentAt.getTime() + 7 * DAY),
  });
  return m!.id;
}

const keyFor = (work: Work, who?: { memberId: string }) =>
  who ? `officer-today|${work}|${who.memberId}` : `officers-today|${work}`;
/** As if this many had been done today, by one officer or by all of them. */
const setUsed = (
  work: Work,
  count: number,
  who?: { memberId: string },
  at = now(),
) => {
  const row = { count, lastRequest: at.getTime() };
  return t.db
    .insert(rateLimits)
    .values({ id: randomUUID(), key: keyFor(work, who), ...row })
    .onConflictDoUpdate({ target: rateLimits.key, set: row });
};
const used = async (work: Work, who?: { memberId: string }) =>
  (
    await t.db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.key, keyFor(work, who)))
  )[0]?.count ?? 0;
const queued = async () => (await t.db.select().from(outbox)).length;

const change = (
  memberId: string,
  email = `${randomUUID()}@example.test`,
  by = officer,
) => changeMemberEmail(t.db, by, { memberId, email });
const reset = (memberId: string, by = officer) =>
  forcePasswordReset(t.db, by, { memberId });

describe.each([
  ["sign-in-emails", change, EMAILS, 100, 200],
  [
    "password-resets",
    (id: string, _?: string, by = officer) => reset(id, by),
    RESETS,
    50,
    100,
  ],
] as const)("the day's limit for %s", (work, act, words, each, all) => {
  it("lets an officer reach it, then changes nothing until tomorrow", async () => {
    const pat = await person("pat");
    const sam = await person("sam");
    await setUsed(work, each - 1, officer);
    expect(await act(pat)).toMatchObject({ ok: true });
    expect(await used(work, officer)).toBe(each);

    const before = {
      queued: await queued(),
      accounts: await t.db.select().from(accounts),
      all: await used(work),
    };
    expect(await act(sam)).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: { today: [words.each] },
    });
    expect({
      queued: await queued(),
      accounts: await t.db.select().from(accounts),
      all: await used(work),
    }).toEqual(before);
    expect(await used(work, officer)).toBe(each);

    // Another officer still can.
    expect(await act(sam, undefined, other)).toMatchObject({ ok: true });
    pinClock(new Date(now().getTime() + DAY));
    expect(await act(sam)).toMatchObject({ ok: true });
  });

  it("stops every officer once all of them together have reached it, and says that", async () => {
    const pat = await person("pat");
    await setUsed(work, all, undefined);
    for (const by of [officer, other])
      expect(await act(pat, undefined, by)).toMatchObject({
        fieldErrors: { today: [words.all] },
      });
    // Both reached: the one about everyone is the true one.
    await setUsed(work, each, officer);
    expect(await act(pat)).toMatchObject({
      fieldErrors: { today: [words.all] },
    });
    expect(await queued()).toBe(0);
  });

  it("lets only one of two at once take the last", async () => {
    const pat = await person("pat");
    const sam = await person("sam");
    await setUsed(work, each - 1, officer);
    const both = await Promise.all([act(pat), act(sam)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await used(work, officer)).toBe(each);
  });

  it("doesn't count one that was refused", async () => {
    expect(await act(randomUUID())).toMatchObject({ ok: false });
    expect(await used(work, officer)).toBe(0);
    expect(await used(work)).toBe(0);
  });
});

describe("what counts as changing a sign-in email", () => {
  it("counts a link sent again by an officer, not by the member", async () => {
    const pat = await person("pat");
    await change(pat);
    expect(await used("sign-in-emails", officer)).toBe(1);
    await resendEmailChange(t.db, { memberId: pat }, { memberId: pat });
    expect(await used("sign-in-emails", officer)).toBe(1);
    expect(
      await resendEmailChange(t.db, officer, { memberId: pat }),
    ).toMatchObject({ ok: true });
    expect(await used("sign-in-emails", officer)).toBe(2);
    await setUsed("sign-in-emails", 100, officer);
    expect(
      await resendEmailChange(t.db, officer, { memberId: pat }),
    ).toMatchObject({ fieldErrors: { today: [EMAILS.each] } });
  });

  it("doesn't count a member changing their own", async () => {
    const pat = await person("pat");
    expect(
      await requestEmailChange(
        t.db,
        { memberId: pat },
        { email: address("pat.new"), password: PASSWORD },
      ),
    ).toMatchObject({ ok: true });
    expect(await used("sign-in-emails")).toBe(0);
  });

  it("doesn't count what sends none of these emails", async () => {
    const [nobody] = await t.db
      .insert(members)
      .values({ firstName: "Alum", lastName: "Lee" })
      .returning();
    // A first address, for someone with no account.
    expect(await change(nobody!.id)).toMatchObject({ ok: true });
    // Only the case differs, or nothing does, where the record differs.
    const pat = await person("pat");
    await t.db
      .update(members)
      .set({ email: address("typed") })
      .where(eq(members.id, pat));
    expect(await change(pat, "PAT@example.test")).toMatchObject({ ok: true });
    // Refused: somebody else's address, and somebody no officer may change.
    expect(await change(pat, address("other"))).toMatchObject({ ok: false });
    expect(await change(other.memberId)).toMatchObject({ ok: false });
    expect(await used("sign-in-emails")).toBe(0);
  });

  it("counts a corrected address once an invitation has gone to the old one", async () => {
    const pat = await invited("pat");
    expect(
      await changeInvitationEmail(t.db, officer, {
        memberId: pat,
        email: address("pat.new"),
      }),
    ).toMatchObject({ ok: true });
    expect(await used("sign-in-emails", officer)).toBe(1);
    const sam = await invited("sam");
    expect(await change(sam)).toMatchObject({ ok: true });
    expect(await used("sign-in-emails", officer)).toBe(2);

    await setUsed("sign-in-emails", 100, officer);
    const lee = await invited("lee");
    for (const refused of [
      await change(lee),
      await changeInvitationEmail(t.db, officer, {
        memberId: lee,
        email: address("lee.new"),
      }),
    ])
      expect(refused).toMatchObject({ fieldErrors: { today: [EMAILS.each] } });
    const [still] = await t.db
      .select()
      .from(members)
      .where(eq(members.id, lee));
    expect(still!.email).toBe(address("lee"));
  });

  it("doesn't count one whose old address bounced, which only gets a new invitation", async () => {
    const pat = await invited("pat");
    await t.db
      .update(members)
      .set({ emailBouncedAt: now() })
      .where(eq(members.id, pat));
    expect(await change(pat)).toMatchObject({ ok: true });
    expect(await used("sign-in-emails")).toBe(0);
  });

  it("lets one officer correct 150 whose invitations are still held", async () => {
    process.env.VERCEL_ENV = "production";
    pinClock(new Date("2026-12-28T20:00:00Z"));
    const pat = await invited("pat", new Date("2027-01-01T08:00:00Z"));
    for (let i = 0; i < 150; i++)
      expect(
        await changeInvitationEmail(t.db, officer, {
          memberId: pat,
          email: address(`pat.${i}`),
        }),
      ).toMatchObject({ ok: true });
    expect(await used("sign-in-emails")).toBe(0);
  }, 60_000);
});

describe("updating members from a file", () => {
  const file = (rows: [string, string, string?][]) => ({
    columns: ["HQ ID", "Email", "Phone"],
    rows: rows.map(([id, email, phone = ""]) => [id, email, phone]),
  });
  const update = (sent: ReturnType<typeof file>, by = officer) =>
    updateMembers(t.db, by, { id: randomUUID(), ...sent });
  const people = async (count: number, start = 0) => {
    const ids: string[] = [];
    for (let i = start; i < start + count; i++)
      ids.push(await person(`person-${i}`));
    return ids;
  };
  const left = async (sent: ReturnType<typeof file>, by = officer) => {
    const preview = await previewMemberUpdate(t.db, by, sent);
    if (!preview.ok) throw new Error(preview.error);
    return preview.data.signInEmails;
  };

  it("takes the whole chapter in one go, and counts each address", async () => {
    const sent = file(
      (await people(70)).map((id, i) => [id, address(`new-${i}`)]),
    );
    expect(await left(sent)).toEqual({ changes: 70, left: 100 });
    expect(await update(sent)).toMatchObject({
      ok: true,
      data: { updated: 70, links: 70 },
    });
    expect(await used("sign-in-emails", officer)).toBe(70);
    expect(await used("sign-in-emails")).toBe(70);
    // The same file again changes nothing, so it counts nothing.
    expect(await left(sent)).toEqual({ changes: 0, left: 30 });
  }, 60_000);

  it("changes nothing at all when more are in it than are left", async () => {
    const [a, b, c] = await people(3);
    const sent = file([
      [a!, address("a.new")],
      [b!, address("b.new"), "619-555-0142"],
      [c!, "", "619-555-0143"],
    ]);
    await setUsed("sign-in-emails", 99, officer);
    expect(await left(sent)).toEqual({ changes: 2, left: 1 });
    const before = await t.db.select().from(members).orderBy(members.id);
    expect(await update(sent)).toMatchObject({
      ok: false,
      fieldErrors: { today: [EMAILS.each] },
    });
    expect(await t.db.select().from(members).orderBy(members.id)).toEqual(
      before,
    );
    expect(await queued()).toBe(0);
    expect(await used("sign-in-emails", officer)).toBe(99);

    // With one left out, the rest goes through, phones included.
    expect(
      await update(
        file([
          [a!, address("a.new")],
          [b!, "", "619-555-0142"],
          [c!, "", "619-555-0143"],
        ]),
      ),
    ).toMatchObject({ ok: true, data: { updated: 3, links: 1 } });
    expect(await used("sign-in-emails", officer)).toBe(100);
  });

  it("goes by the fewer of what's left for the officer and for all of them", async () => {
    const [a] = await people(1);
    const sent = file([[a!, address("a.new")]]);
    await setUsed("sign-in-emails", 60, officer);
    await setUsed("sign-in-emails", 190);
    expect(await left(sent)).toEqual({ changes: 1, left: 10 });
    expect(await left(sent, other)).toEqual({ changes: 1, left: 10 });
    await setUsed("sign-in-emails", 200);
    expect(await left(sent)).toEqual({ changes: 1, left: 0 });
    await setUsed(
      "sign-in-emails",
      200,
      undefined,
      new Date(now().getTime() - DAY),
    );
    expect(await left(sent)).toEqual({ changes: 1, left: 40 });
  });

  it("counts corrected addresses of people already invited, not of held ones", async () => {
    const pat = await invited("pat");
    const sam = await invited("sam", new Date(now().getTime() + DAY));
    const sent = file([
      [pat, address("pat.new")],
      [sam, address("sam.new")],
    ]);
    expect(await left(sent)).toEqual({ changes: 1, left: 100 });
    expect(await update(sent)).toMatchObject({ ok: true });
    expect(await used("sign-in-emails", officer)).toBe(1);
  });
});

it("leaves no count behind for a change nobody made", async () => {
  await reset(randomUUID());
  expect(
    await t.db
      .select()
      .from(rateLimits)
      .where(like(rateLimits.key, "officer%")),
  ).toEqual([]);
});
