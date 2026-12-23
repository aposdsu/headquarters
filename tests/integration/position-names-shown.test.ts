import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addHolders } from "@/server/actions/groups.ts";
import { listBudgets } from "@/server/budgets.ts";
import { listCalendarEditors } from "@/server/calendar-editors.ts";
import {
  admins,
  auditLog,
  budgets,
  calendarEditors,
  calendars,
  featureSwitchAudience,
  featureSwitches,
  grants,
  groups,
  ledgerEntries,
  members,
  positionHolders,
  positions,
  roles,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { loadAudience } from "@/server/features/store.ts";
import { listGroups } from "@/server/groups.ts";
import { listLedger } from "@/server/ledger.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { listGrants } from "@/server/roles.ts";
import { positionAccountsOf } from "@/server/shared-files/check.ts";
import { chapterToday } from "@/server/chapter-time.ts";
import { getChapterSettings } from "@/server/chapter-settings.ts";
import { addDays } from "@/lib/term-dates.ts";
import { createTestDb } from "../support/db.ts";

// Two positions called Warden, in East and West, and one called Scribe. Every
// place that names one without its group beside it says which Warden it is,
// and leaves Scribe alone.

let t: Awaited<ReturnType<typeof createTestDb>>;
let me: string;
let other: string;
let term: { id: string; startsOn: string };
let next: { id: string };
let warden: string;
let scribe: string;
beforeAll(async () => {
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  const today = chapterToday((await getChapterSettings(t.db)).timeZone);
  const [east, west] = await t.db
    .insert(groups)
    .values([{ name: "East" }, { name: "West" }])
    .returning();
  const made = await t.db
    .insert(positions)
    .values([
      { name: "Warden", groupId: east!.id, accountEmail: "w@example.org" },
      { name: "Warden", groupId: west!.id },
      { name: "Scribe", groupId: east!.id },
    ])
    .returning();
  warden = made[0]!.id;
  scribe = made[2]!.id;
  const people = await t.db
    .insert(members)
    .values([
      { firstName: "Riley", lastName: "Nguyen" },
      { firstName: "Alex", lastName: "Kim" },
    ])
    .returning();
  me = people[0]!.id;
  other = people[1]!.id;
  await t.db.insert(admins).values({ memberId: me });
  const made2 = await t.db
    .insert(terms)
    .values([
      {
        name: "Now",
        startsOn: addDays(today, -30),
        endsOn: addDays(today, 30),
      },
      {
        name: "Next",
        startsOn: addDays(today, 40),
        endsOn: addDays(today, 90),
      },
    ])
    .returning();
  term = made2[0]!;
  next = made2[1]!;
  await t.db.insert(featureSwitches).values([
    { name: "groups-and-positions", state: "everyone" },
    { name: "transitions", state: "everyone" },
  ]);
});
afterAll(() => t.close());

it("names the position on budgets, in the ledger and on grants", async () => {
  const made = await t.db
    .insert(budgets)
    .values(
      [warden, scribe].map((positionId) => ({
        termId: term.id,
        positionId,
        name: "As it was saved",
        cents: 100,
      })),
    )
    .returning();
  const access = await loadAccess(t.db, me);
  expect(
    (await listBudgets(t.db, access, term.id)).map((b) => b.name).sort(),
  ).toEqual(["Scribe", "Warden (East)"]);

  await t.db.insert(ledgerEntries).values([
    ...made.map((b) => ({
      direction: "out",
      cents: 10,
      enteredOn: term.startsOn,
      category: "Food",
      note: "Snacks",
      budgetId: b.id,
    })),
    {
      direction: "in",
      cents: 10,
      enteredOn: term.startsOn,
      category: "Dues",
      note: "Dues",
    },
  ]);
  const { entries } = await listLedger(t.db);
  expect(entries.map((e) => e.budgetName ?? "none").sort()).toEqual([
    "Scribe",
    "Warden (East)",
    "none",
  ]);
  expect(entries[0]).not.toHaveProperty("positionId");

  const [role] = await t.db.insert(roles).values({ name: "Keys" }).returning();
  await t.db.insert(grants).values(
    [warden, scribe].map((positionId) => ({
      roleId: role!.id,
      termId: term.id,
      positionId,
    })),
  );
  const given = await listGrants(t.db, term.id);
  expect(
    given.filter((g) => g.roleId === role!.id).map((g) => g.holder.name),
  ).toEqual(["Scribe", "Warden (East)"]);
});

it("names it among a calendar's editors, a switch's people and the accounts to share as", async () => {
  const [calendar] = await t.db
    .insert(calendars)
    .values({ name: "Work days", color: "blue" })
    .returning();
  await t.db.insert(calendarEditors).values(
    [warden, scribe].map((positionId) => ({
      calendarId: calendar!.id,
      positionId,
    })),
  );
  const access = await loadAccess(t.db, me);
  const editors = await listCalendarEditors(t.db, calendar!, access);
  expect(
    editors.filter((e) => e.kind === "position").map((e) => e.name),
  ).toEqual(["Scribe", "Warden (East)"]);

  await t.db
    .insert(featureSwitches)
    .values({ name: "blog", state: "some" })
    .onConflictDoNothing();
  await t.db
    .insert(featureSwitchAudience)
    .values({ switchName: "blog", positionId: warden });
  expect((await loadAudience(t.db, "blog")).map((a) => a.name)).toEqual([
    "Warden (East)",
  ]);

  expect(await positionAccountsOf(t.db, [warden])).toEqual([
    { position: "Warden (East)", account: "w@example.org" },
  ]);
  const listed = (await listGroups(t.db, null)).flatMap((g) => g.positions);
  expect(listed.find((p) => p.id === warden)).toMatchObject({
    name: "Warden",
    called: "Warden (East)",
  });
});

it("names it in the audit log and on the hand-over's task", async () => {
  await t.db
    .insert(positionHolders)
    .values({ positionId: warden, memberId: me, termId: term.id });
  const added = await addHolders(
    t.db,
    { memberId: me },
    { positionId: warden, termId: next.id, memberIds: [other] },
  );
  expect(added.ok).toBe(true);
  const log = await t.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.recordId, warden));
  expect(log.map((r) => r.recordName)).toEqual(["Warden (East)"]);
  expect((await t.db.select().from(tasks)).map((r) => r.title)).toContain(
    "Hand over Warden (East)",
  );
});
