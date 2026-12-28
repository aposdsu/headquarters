// The words of Reports and notifications that the 2026-12-28 wording pass set
// (DESIGN.md, Wording of messages). Vitest + PGlite. The screens are in
// reports.spec.ts, reports.alone.spec.ts and notifications-unsubscribe.spec.ts.
//
//   The Reports pages with no term yet say, by who can add one (Change chapter
//   settings): "Add a term first, in Settings › Terms." to them, and "There's
//   no term yet. An admin adds one in Settings › Terms." to everyone else with
//   View reports. The pages call noTerm(access) in
//   app/(app)/(shell)/reports/no-term.ts.
//
//   The unsubscribe page says "You won't get emails about <words> anymore."
//   with each kind's own words (server/notifications/kinds.ts, `about`).
import { afterEach, describe, expect, it } from "vitest";
import { pinClock, unpinClock } from "../../server/clock.ts";
import { createTestDb } from "../support/db.ts";
import * as schema from "../../server/db/schema.ts";
import { loadAccess } from "../../server/permissions/check.ts";
import { SETTING_KINDS } from "../../server/notifications/kinds.ts";
import { noTerm } from "../../app/(app)/(shell)/reports/no-term.ts";

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  unpinClock();
  while (open.length) await open.pop()!.close();
});

describe("Reports with no term yet", () => {
  it("Confirm someone who can add a term is told to, and everyone else with View reports is told an admin does", async () => {
    // A role's permissions count while its term is on.
    pinClock(new Date("2027-04-01T20:00:00Z"));
    const t = await createTestDb();
    open.push(t);
    const { db } = t;
    const [term] = await db
      .insert(schema.terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        requirementsStartOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      })
      .returning();
    let n = 0;
    const officer = async (...permissions: string[]) => {
      const [m] = await db
        .insert(schema.members)
        .values({
          firstName: "Zed",
          lastName: `Officer${++n}`,
          email: `officer${n}@example.test`,
        })
        .returning();
      const [role] = await db
        .insert(schema.roles)
        .values({ name: `Role ${n}` })
        .returning();
      for (const permission of permissions) {
        await db
          .insert(schema.rolePermissions)
          .values({ roleId: role!.id, permission });
      }
      await db
        .insert(schema.grants)
        .values({ roleId: role!.id, termId: term!.id, memberId: m!.id });
      return noTerm(await loadAccess(db, m!.id));
    };
    const [admin] = await db
      .insert(schema.members)
      .values({
        firstName: "Ada",
        lastName: "Admin",
        email: "ada@example.test",
      })
      .returning();
    await db.insert(schema.admins).values({ memberId: admin!.id });

    const add = "Add a term first, in Settings › Terms.";
    const ask = "There's no term yet. An admin adds one in Settings › Terms.";
    expect(await officer("view-reports", "change-chapter-settings")).toBe(add);
    expect(await officer("view-reports")).toBe(ask);
    expect(await officer("view-reports", "change-term-dates")).toBe(ask);
    expect(noTerm(await loadAccess(db, admin!.id))).toBe(add);
  });
});

describe("What the unsubscribe page says after 'You won't get emails about'", () => {
  const wanted = [
    "new blog posts",
    "your blog posts being published or sent back",
    "blog posts waiting for your approval",
    "closed events waiting for your approval",
    "events being moved or changed",
    "events being cancelled",
    "events being deleted",
    "your sign-ups and open spots",
    "events coming up",
    "your suggested events",
    "attendance or credit changes",
    "falling behind on a requirement",
    "new tasks",
    "tasks coming due or overdue",
    "your forms being approved or sent back",
    "dues and late fees",
    "store orders being marked paid",
    "announcements",
    "meeting minutes",
    "new shared files",
    "shared files that stop opening",
    "new messages",
    "reported messages",
    "events waiting to be closed",
    "forms waiting for your approval",
    "subscribed calendars that can't be read",
    "chapter calendars missing from Google",
    "suggested events",
    "choosing the day requirements start",
    "members who have paid more than they owe",
    "terms that need setting up",
  ];

  it("Confirm each kind's words are the designer's, and the term kind says 'terms that need setting up'", () => {
    const about = SETTING_KINDS.map((k) => k.about);
    for (const words of wanted) expect(about).toContain(words);
    expect(about).not.toContain("new terms that need you");
  });

  it("Confirm every kind's words read after 'about' and before 'anymore': lower case, no full stop, no 'HQ'", () => {
    for (const { id, about } of SETTING_KINDS) {
      expect(about, id).toMatch(/^[a-z]/);
      expect(about, id).not.toMatch(/[.!?]$/);
      expect(about, id).not.toMatch(/\bHQ\b/);
    }
  });
});
