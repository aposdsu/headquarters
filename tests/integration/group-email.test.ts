import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendGroupEmail } from "@/server/actions/group-email.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  chapterSettings,
  featureSwitches,
  googleConnections,
  grants,
  groupEmailAudiences,
  groupEmails,
  groups,
  memberAccountTypes,
  members,
  outbox,
  positions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import type { Database } from "@/server/db/index.ts";
import { holdEmails } from "@/server/email/limit.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  audienceLines,
  getGroupEmail,
  groupEmailChoices,
  groupEmailPreview,
  type Covered,
} from "@/server/group-email.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { noteStopped } from "@/server/stopped.ts";
import { createTestDb } from "../support/db.ts";

// Runs after sending has looked for an earlier try and before it saves, where
// the first of two tries sent together lands.
const race = vi.hoisted(() => ({
  land: null as ((tx: Database) => Promise<void>) | null,
}));
vi.mock("@/server/group-email.ts", async (original) => {
  const real = await original<typeof import("@/server/group-email.ts")>();
  return {
    ...real,
    coveredMembers: async (
      ...args: Parameters<typeof real.coveredMembers>
    ): Promise<Covered[]> => {
      const { land } = race;
      race.land = null;
      await land?.(args[0]);
      return real.coveredMembers(...args);
    },
  };
});

const NOW = new Date("2027-02-10T20:00:00Z");
const NOBODY = "Nobody would get this email. Choose someone else.";

let t: Awaited<ReturnType<typeof createTestDb>>;
let termId: string;
let typeId: string;
let otherTypeId: string;
let officer: { memberId: string };
beforeEach(async () => {
  pinClock(NOW);
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "group-email", state: "everyone" });
  clearSwitchCache();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term!.id;
  const types = await t.db
    .insert(accountTypes)
    .values([
      { name: "Active", pluralName: "Actives" },
      { name: "Alumnus", pluralName: "Alumni" },
    ])
    .returning();
  [typeId, otherTypeId] = [types[0]!.id, types[1]!.id];
  const [me] = await t.db
    .insert(members)
    .values({ firstName: "Priya", lastName: "Raman", email: "p@example.test" })
    .returning();
  officer = { memberId: me!.id };
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Emails" })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "email-a-group" });
  await t.db.insert(grants).values({ roleId: role!.id, termId, ...officer });
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  clearSwitchCache();
  await t.close();
});

async function active(
  firstName: string,
  email: string | null,
  { bounces = false, accountTypeId = typeId } = {},
) {
  const [m] = await t.db
    .insert(members)
    .values({
      firstName,
      lastName: "Lee",
      email,
      emailBouncedAt: bounces ? NOW : null,
    })
    .returning();
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: m!.id, termId, accountTypeId });
  return m!.id;
}

const to = (...accountTypeIds: string[]) => ({
  accountTypeIds,
  groupIds: [],
  positionIds: [],
});
const send = (over: object = {}) =>
  sendGroupEmail(t.db, officer, {
    id: randomUUID(),
    subject: "Meeting moved",
    body: "<p>Hi {first name}, it's on Thursday.</p>",
    audience: to(typeId),
    ...over,
  });
const pageOf = async (id: string) =>
  (await getGroupEmail(t.db, await loadAccess(t.db, officer.memberId), id))!;

it("says so when a changed second try finds the first one sent", async () => {
  await active("Ada", "ada@example.test");
  await active("Al", "al@example.test", { accountTypeId: otherTypeId });
  const id = randomUUID();
  const first = { id, audience: to(typeId, otherTypeId) };
  expect(await send(first)).toEqual({ ok: true, data: { id } });
  // The order they were chosen in isn't a change.
  expect(await send({ id, audience: to(otherTypeId, typeId) })).toEqual({
    ok: true,
    data: { id },
  });
  for (const change of [
    { subject: "Meeting moved again" },
    { body: "<p>Hi {first name}, it's on Friday.</p>" },
    { audience: to(typeId) },
  ]) {
    expect(await send({ ...first, ...change })).toEqual({
      ok: true,
      data: { id, changed: true },
    });
  }
  const rows = await t.db.select().from(groupEmails);
  expect(rows.map((r) => r.subject)).toEqual(["Meeting moved"]);
  expect(await t.db.select().from(outbox)).toHaveLength(1);
});

it("answers a second try that arrives while the first is saving", async () => {
  await active("Ada", "ada@example.test");
  const id = randomUUID();
  const land = async (tx: Database) => {
    await tx.insert(groupEmails).values({
      id,
      sentByMemberId: officer.memberId,
      subject: "Meeting moved",
      body: "<p>Hi {first name}, it's on Thursday.</p>",
      recipientCount: 1,
      skippedBounced: 0,
    });
    await tx
      .insert(groupEmailAudiences)
      .values({ groupEmailId: id, accountTypeId: typeId });
  };
  race.land = land;
  expect(await send({ id })).toEqual({ ok: true, data: { id } });
  // Only the first try queues the email.
  expect(await t.db.select().from(outbox)).toHaveLength(0);

  await t.db.delete(groupEmails);
  race.land = land;
  expect(await send({ id, subject: "Changed" })).toEqual({
    ok: true,
    data: { id, changed: true },
  });
  expect(await t.db.select().from(groupEmails)).toHaveLength(1);
});

it("never answers for an email someone else sent", async () => {
  await active("Ada", "ada@example.test");
  const id = randomUUID();
  await send({ id });
  await t.db.update(groupEmails).set({ sentByMemberId: null });
  expect(await send({ id })).toEqual({ ok: false, error: "not-found" });
});

it("refuses an email nobody would get", async () => {
  const refused = {
    ok: false,
    error: "invalid-input",
    fieldErrors: { audience: [NOBODY] },
  };
  expect(await send()).toEqual(refused);
  await active("Grace", "grace@example.test", { bounces: true });
  await active("Zoe", null);
  expect(await send()).toEqual(refused);
  expect(await t.db.select().from(groupEmails)).toHaveLength(0);
  expect(await t.db.select().from(outbox)).toHaveLength(0);
});

it("counts and names members who have no email", async () => {
  await active("Ada", "ada@example.test");
  await active("Grace", "grace@example.test", { bounces: true });
  const zoe = await active("Zoe", null);
  const preview = await groupEmailPreview(
    t.db,
    await loadAccess(t.db, officer.memberId),
    to(typeId),
  );
  expect(preview.count).toBe(3);
  expect(preview.bounced.map((m) => m.name)).toEqual(["Grace Lee"]);
  expect(preview.noEmail).toEqual([{ memberId: zoe, name: "Zoe Lee" }]);
  expect(preview.sample.map((m) => m.name)).toEqual(["Ada Lee"]);
});

it("keeps who was skipped when the email went out", async () => {
  const ada = await active("Ada", "ada@example.test");
  const grace = await active("Grace", "grace@example.test", { bounces: true });
  const zoe = await active("Zoe", null);
  const noah = await active("Noah", "noah@example.test", { bounces: true });
  const id = randomUUID();
  await send({ id });

  // Grace's address is corrected, and Ada's starts bouncing after her copy.
  await t.db
    .update(members)
    .set({ email: "grace.new@example.test", emailBouncedAt: null })
    .where(eq(members.id, grace));
  await t.db
    .update(members)
    .set({ emailBouncedAt: NOW })
    .where(eq(members.id, ada));

  const page = await pageOf(id);
  expect(page.recipients).toBe(1);
  expect(page.skippedCount).toBe(3);
  expect(
    page.skipped.map((m) => [m.memberId, m.email, m.reason, m.now]),
  ).toEqual([
    [grace, "grace.new@example.test", "bounces", "works"],
    [noah, "noah@example.test", "bounces", "bounces"],
    [zoe, null, "no-email", "no-email"],
  ]);
});

it("lists nobody who has left the chapter since, and keeps the count", async () => {
  await active("Ada", "ada@example.test");
  const grace = await active("Grace", "grace@example.test", { bounces: true });
  const zoe = await active("Zoe", null);
  const id = randomUUID();
  await send({ id });
  await t.db.update(members).set({ removedAt: NOW }).where(eq(members.id, zoe));
  const page = await pageOf(id);
  expect(page.skipped.map((m) => m.memberId)).toEqual([grace]);
  expect(page.skippedCount).toBe(2);
});

it("names the account types a chosen one brings, for the page, the list and the footer", async () => {
  await active("Ada", "ada@example.test");
  await t.db.insert(accountTypes).values([
    {
      name: "Half active",
      pluralName: "Half actives",
      sortOrder: 9,
      buildsOnId: typeId,
    },
  ]);
  const id = randomUUID();
  await send({ id });
  const line = "Actives, Half actives";
  expect((await pageOf(id)).to).toBe(line);
  expect((await audienceLines(t.db, [id])).get(id)).toBe(line);

  // Deleted since: it was never what the email was for.
  await t.db
    .update(accountTypes)
    .set({ deletedAt: NOW })
    .where(eq(accountTypes.name, "Half active"));
  expect((await audienceLines(t.db, [id])).get(id)).toBe("Actives");
});

it("offers each position with its group, since two can share a name", async () => {
  const [board, service] = await t.db
    .insert(groups)
    .values([{ name: "Executive Board" }, { name: "Service" }])
    .returning();
  await t.db.insert(positions).values([
    { name: "President", groupId: service!.id },
    { name: "President", groupId: board!.id },
  ]);
  const choices = await groupEmailChoices(
    t.db,
    await loadAccess(t.db, officer.memberId),
  );
  expect(
    choices
      .filter((c) => c.kind === "position")
      .map((c) => [c.name, c.group, c.called]),
  ).toEqual([
    ["President", "Executive Board", "President (Executive Board)"],
    ["President", "Service", "President (Service)"],
  ]);
});

it("names a position's group when another shares its name, even with one chosen", async () => {
  const made = await t.db
    .insert(groups)
    .values([{ name: "Executive Board" }, { name: "Service" }])
    .returning();
  const presidents = await t.db
    .insert(positions)
    .values(made.map((g) => ({ name: "President", groupId: g.id })))
    .returning();
  const [both, one] = [randomUUID(), randomUUID()];
  for (const id of [both, one]) {
    await t.db.insert(groupEmails).values({
      id,
      sentByMemberId: officer.memberId,
      subject: "Hello",
      body: "<p>Hi</p>",
      recipientCount: 2,
      skippedBounced: 0,
    });
  }
  await t.db
    .insert(groupEmailAudiences)
    .values([
      ...presidents.map((p) => ({ groupEmailId: both, positionId: p.id })),
      { groupEmailId: one, positionId: presidents[0]!.id },
    ]);
  const lines = await audienceLines(t.db, [both, one]);
  expect(lines.get(both)!.split(", ").toSorted()).toEqual([
    "President (Executive Board)",
    "President (Service)",
  ]);
  expect(lines.get(one)).toBe("President (Executive Board)");
});

it("lists nobody for an email sent before who was skipped was kept", async () => {
  await active("Grace", "grace@example.test", { bounces: true });
  const id = randomUUID();
  await t.db.insert(groupEmails).values({
    id,
    sentByMemberId: officer.memberId,
    subject: "Old",
    body: "<p>Hi</p>",
    recipientCount: 5,
    skippedBounced: 2,
  });
  const page = await pageOf(id);
  expect(page.skippedCount).toBe(2);
  expect(page.skipped).toEqual([]);
});

it("says a waiting email can't go out while the sending account is connected as another address or lost its access", async () => {
  const id = randomUUID();
  await t.db.insert(groupEmails).values({
    id,
    sentByMemberId: officer.memberId,
    subject: "Dues",
    body: "<p>Hi</p>",
    recipientCount: 2,
    skippedBounced: 0,
  });
  await t.db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: "new@example.test" });
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  await saveGoogleConnection(t.db, {
    account: "sending",
    email: "old@example.test",
    refreshToken: "refresh-old",
    scopes: [],
  });
  const cantSend = async () =>
    (await getGroupEmail(
      t.db,
      (await loadAccess(t.db, officer.memberId))!,
      id,
    ))!.cantSend;
  expect(await cantSend()).toBe(true);

  await t.db.update(googleConnections).set({ email: "New@example.test" });
  expect(await cantSend()).toBe(false);

  await t.db.update(googleConnections).set({ brokenAt: NOW });
  expect(await cantSend()).toBe(true);
});

it("says HQ tries again while Gmail's limit lasts, but not once the account lacks the permission to send", async () => {
  const id = randomUUID();
  await t.db.insert(groupEmails).values({
    id,
    sentByMemberId: officer.memberId,
    subject: "Dues",
    body: "<p>Hi</p>",
    recipientCount: 2,
    skippedBounced: 0,
  });
  await t.db
    .insert(outbox)
    .values({ key: `group-email:${id}`, kind: "group-email", payload: { id } });
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  const email = "sending@example.test";
  await saveGoogleConnection(t.db, {
    account: "sending",
    email,
    refreshToken: "refresh",
    scopes: [],
  });
  await holdEmails(t.db, { kind: "sending", retryAt: null });
  const shown = async () =>
    (await getGroupEmail(
      t.db,
      (await loadAccess(t.db, officer.memberId))!,
      id,
    ))!;
  expect(await shown()).toMatchObject({
    cantSend: false,
    heldUntil: expect.any(Date),
  });

  await noteStopped(t.db, "sending", "permission");
  await t.db.update(googleConnections).set({ refusedAt: NOW });
  expect(await shown()).toMatchObject({ cantSend: true, heldUntil: null });
});
