import { afterEach, beforeEach, expect, it } from "vitest";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import {
  CHAPTER_SETTING_DEFAULTS,
  getChapterSettings,
} from "@/server/chapter-settings.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  auditLog,
  grants,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  actor = { memberId: member.id };
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("puts a setting back to its default with null, and logs each field, never the address for replies", async () => {
  await changeChapterSettings(t.db, actor, {
    contactEmail: "exec@example.org",
    workspaceDomain: "Example.ORG",
  });
  expect(await getChapterSettings(t.db)).toMatchObject({
    contactEmail: "exec@example.org",
    workspaceDomain: "example.org",
  });

  expect(
    await changeChapterSettings(t.db, actor, { contactEmail: null }),
  ).toMatchObject({ ok: true });
  expect((await getChapterSettings(t.db)).contactEmail).toBeNull();

  // One save's entries share their time, so they're in field order within it.
  const entries = await t.db
    .select()
    .from(auditLog)
    .orderBy(auditLog.at, auditLog.field);
  expect(
    entries.map(({ summary, field, before, after, withheld }) => ({
      summary,
      field,
      before,
      after,
      withheld,
    })),
  ).toEqual([
    {
      summary:
        "Changed the chapter's address for replies, Google Workspace domain",
      field: "Address for replies",
      before: null,
      after: null,
      withheld: true,
    },
    {
      summary:
        "Changed the chapter's address for replies, Google Workspace domain",
      field: "Google Workspace domain",
      before: null,
      after: "example.org",
      withheld: false,
    },
    {
      summary: "Changed the chapter's address for replies",
      field: "Address for replies",
      before: null,
      after: null,
      withheld: true,
    },
  ]);
  expect(JSON.stringify(entries)).not.toContain("exec@example.org");
});

it("refuses an empty change, a bad color and a name that can't be reset", async () => {
  for (const input of [{}, { color: "blue" }, { name: null }]) {
    expect(await changeChapterSettings(t.db, actor, input)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
  }
  expect(await getChapterSettings(t.db)).toEqual(CHAPTER_SETTING_DEFAULTS);
});

it("decides which term is today in the chapter's time zone", async () => {
  // 2027-02-10 20:00 UTC is already Feb 11 in Tokyo, the grant's term's first day.
  const [term] = await t.db
    .insert(terms)
    .values({ name: "Late", startsOn: "2027-02-11", endsOn: "2027-05-14" })
    .returning();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz" })
    .returning();
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Events" })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "edit-all-calendars" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId: term.id, memberId: member.id });

  expect(can(await loadAccess(t.db, member.id), "edit-all-calendars")).toBe(
    false,
  );
  await changeChapterSettings(t.db, actor, { timeZone: "Asia/Tokyo" });
  expect(can(await loadAccess(t.db, member.id), "edit-all-calendars")).toBe(
    true,
  );
});
