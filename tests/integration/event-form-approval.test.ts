import { afterAll, beforeAll, expect, it } from "vitest";
import { loadFormData } from "@/app/(app)/(shell)/events/form-data";
import {
  calendars,
  grants,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { createTestDb } from "../support/db.ts";

// A chapter that hasn't made a calendar yet has none to list, which mustn't
// read as "every calendar needs approval" for someone who edits them all.
let t: Awaited<ReturnType<typeof createTestDb>>;
let officer: string;
let suggester: string;

beforeAll(async () => {
  // Roles count only during their term.
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning({ id: terms.id });
  const holding = async (
    lastName: string,
    permission: "edit-all-calendars" | "suggest-events",
  ) => {
    const [member] = await t.db
      .insert(members)
      .values({
        firstName: "Test",
        lastName,
        email: `${lastName}@example.test`,
      })
      .returning({ id: members.id });
    const [role] = await t.db
      .insert(roles)
      .values({ name: `Test ${lastName}` })
      .returning({ id: roles.id });
    await t.db.insert(rolePermissions).values({ roleId: role!.id, permission });
    await t.db
      .insert(grants)
      .values({ roleId: role!.id, termId: term!.id, memberId: member!.id });
    return member!.id;
  };
  officer = await holding("officer", "edit-all-calendars");
  suggester = await holding("suggester", "suggest-events");
});
afterAll(async () => {
  unpinClock();
  await t.close();
});

it("knows who edits calendars while the chapter has none", async () => {
  await t.db.delete(calendars);
  const form = async (id: string) =>
    loadFormData(t.db, await loadAccess(t.db, id), null);

  expect(await form(officer)).toMatchObject({
    calendars: [],
    editsCalendars: true,
  });
  expect(await form(suggester)).toMatchObject({
    calendars: [],
    editsCalendars: false,
  });
});
