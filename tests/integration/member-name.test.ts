import { desc, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { saveProfileAnswers } from "@/server/actions/members.ts";
import { listAuditLog } from "@/server/audit-log.ts";
import { REBUILD_KIND } from "@/server/blog/rebuild.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadMemberNames } from "@/server/members/name.ts";
import { createTestDb } from "../support/db.ts";

// Correcting a member's first or last name once they've joined, and what
// follows it. Most of HQ reads the name from the member, so it changes at once;
// their sign-in account and the blog's public files keep a copy.

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;
let officer: { memberId: string };
let jordan: string;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db
    .insert(s.featureSwitches)
    .values({ name: "roster", state: "everyone" });
  clearSwitchCache();
  const [riley] = await t.db
    .insert(s.members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(s.admins).values({ memberId: riley.id });
  officer = { memberId: riley.id };
  await t.db.insert(s.accounts).values({
    id: "jordan-account",
    name: "Jordon Leigh",
    email: "jordan@example.test",
  });
  const [member] = await t.db
    .insert(s.members)
    .values({
      firstName: "Jordon",
      lastName: "Leigh",
      accountId: "jordan-account",
    })
    .returning();
  jordan = member.id;
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
  unpinClock();
  await t.close();
});

const save = (input: Record<string, unknown>, by = officer) =>
  saveProfileAnswers(t.db, by, { memberId: jordan, ...input });
const shown = async () =>
  (await loadMemberNames(t.db, [jordan])).get(jordan)!.name;
const accountName = async () =>
  (
    await t.db
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.id, "jordan-account"))
  )[0].name;
const rebuilds = () => t.db.$count(s.outbox, eq(s.outbox.kind, REBUILD_KIND));
const log = async () =>
  (await t.db.select().from(s.auditLog).orderBy(desc(s.auditLog.at))).map(
    ({ action, summary, field, recordId, recordName }) => ({
      action,
      summary,
      field,
      recordId,
      recordName,
    }),
  );

const post = (readers: "public" | "members") =>
  t.db.insert(s.blogPosts).values({
    title: "Service day",
    slug: `service-day-${readers}`,
    authorMemberId: jordan,
    state: "published",
    readers,
    publishedAt: new Date("2027-02-01T20:00:00Z"),
  });

it("corrects a first and last name, everywhere HQ shows it, with one entry for each name changed in the record of changes", async () => {
  expect(await save({ firstName: " Jordan ", lastName: "Lee" })).toMatchObject({
    ok: true,
    data: { name: "Jordan Lee" },
  });
  expect(await shown()).toBe("Jordan Lee");
  expect(await accountName()).toBe("Jordan Lee");
  const entries = await log();
  expect(entries.map((e) => e.field).sort()).toEqual([
    "First name",
    "Last name",
  ]);
  for (const e of entries) {
    expect(e).toMatchObject({
      action: "members.saveProfileAnswers",
      summary: "Changed a member's name",
      recordId: jordan,
      recordName: "Jordan Lee",
    });
  }
});

it("corrects one name and leaves the other", async () => {
  expect(await save({ lastName: "Lee" })).toMatchObject({ ok: true });
  expect(await shown()).toBe("Jordon Lee");
});

it("rebuilds the blog's public files when the author of a public post is shown under a new name, and not otherwise", async () => {
  await post("members");
  await save({ lastName: "Lee" });
  expect(await rebuilds()).toBe(0);
  await post("public");
  await save({ firstName: "Jordan" });
  expect(await rebuilds()).toBe(1);
  // The same name again, or a first name behind the preferred one, shows nothing new.
  await save({ firstName: "Jordan" });
  await save({ preferredFirstName: "Jordan" });
  await save({ firstName: "Jordana" });
  expect(await rebuilds()).toBe(1);
  await save({ preferredFirstName: "Jo" });
  expect(await rebuilds()).toBe(2);
  expect(await accountName()).toBe("Jo Lee");
});

it("refuses an empty or too long name, and saves nothing with it", async () => {
  for (const [field, value, message] of [
    ["firstName", "  ", "Enter a first name."],
    ["lastName", "", "Enter a last name."],
    [
      "lastName",
      "x".repeat(51),
      "Keep the last name to 50 characters or fewer.",
    ],
  ]) {
    const r = await save({ [field]: value, preferredFirstName: "Jo" });
    expect(r).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { [field]: [message] },
    });
  }
  expect(await shown()).toBe("Jordon Leigh");
  expect(await log()).toEqual([]);
});

it("refuses someone who can't change other members' details", async () => {
  const [sam] = await t.db
    .insert(s.members)
    .values({ firstName: "Sam", lastName: "Ortiz" })
    .returning();
  expect(await save({ lastName: "Lee" }, { memberId: sam.id })).toEqual({
    ok: false,
    error: "forbidden",
  });
  expect(await shown()).toBe("Jordon Leigh");
});

it("lets a member correct their own name, middle name included, and clears the middle name", async () => {
  const own = { memberId: jordan };
  expect(
    await save(
      { firstName: "Jordan", middleName: "Ray", lastName: "Lee" },
      own,
    ),
  ).toMatchObject({ ok: true });
  const row = async () =>
    (await t.db.select().from(s.members).where(eq(s.members.id, jordan)))[0];
  expect(await row()).toMatchObject({
    firstName: "Jordan",
    middleName: "Ray",
    lastName: "Lee",
  });
  expect(await save({ middleName: "" }, own)).toMatchObject({ ok: true });
  expect((await row()).middleName).toBeNull();
  // First, middle and last name changed, then the middle name cleared.
  expect((await log()).map((e) => e.summary)).toEqual([
    "Changed a member's name",
    "Changed a member's name",
    "Changed a member's name",
    "Changed a member's name",
  ]);
});

it("shows the corrected name on entries made before it, in the record of changes", async () => {
  await save({ preferredFirstName: "Jory" });
  await save({ preferredFirstName: "", lastName: "Lee", firstName: "Jordan" });
  await t.db
    .insert(s.featureSwitches)
    .values({ name: "audit-log", state: "everyone" });
  clearSwitchCache();
  const log = await listAuditLog(t.db, officer);
  if (!log.ok) throw new Error(log.error);
  expect(log.data.entries.map((e) => e.recordName)).toEqual([
    "Jordan Lee",
    "Jordan Lee",
    "Jordan Lee",
    "Jordan Lee",
  ]);
});

it("still calls a change to anything else a change to the profile", async () => {
  // A form left open sends the name it showed.
  await save({ firstName: "Jordon", preferredFirstName: "Jo" });
  expect((await log())[0].summary).toBe("Changed a member's profile");
});
