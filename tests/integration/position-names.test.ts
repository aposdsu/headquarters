import { afterAll, beforeAll, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { groups, positions } from "@/server/db/schema.ts";
import { loadPositionNames } from "@/server/position-names.ts";
import { audienceNames } from "@/server/profile-fields.ts";
import { audienceWords } from "@/server/tasks.ts";
import { audienceWords as calendarWords } from "../../app/(app)/(shell)/settings/chapter/calendars/who-can-see.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
const id: Record<string, string> = {};
beforeAll(async () => {
  t = await createTestDb();
  const [east, west] = await t.db
    .insert(groups)
    .values([{ name: "East" }, { name: "West" }])
    .returning();
  const deletedAt = new Date("2027-01-01T00:00:00Z");
  const made = await t.db
    .insert(positions)
    .values([
      { name: "Warden", groupId: east!.id },
      { name: "warden", groupId: west!.id },
      { name: "Scribe", groupId: east!.id },
      { name: "Porter", groupId: east!.id },
      { name: "Porter", groupId: west!.id, deletedAt },
      { name: "Usher", groupId: east!.id, deletedAt },
      { name: "Usher", groupId: west!.id, deletedAt },
    ])
    .returning();
  for (const p of made) {
    const group = p.groupId === east!.id ? "east" : "west";
    id[`${group} ${p.name.toLowerCase()}`] = p.id;
  }
});
afterAll(() => t.close());

it("gives a position its group when another in the chapter has its name", async () => {
  const names = await loadPositionNames(t.db);
  expect(names.get(id["east warden"]!)).toBe("Warden (East)");
  expect(names.get(id["west warden"]!)).toBe("warden (West)");
  expect(names.get(id["east scribe"]!)).toBe("Scribe");
  // A deleted one isn't in the chapter any more, but what was sent to it is.
  expect(names.get(id["east porter"]!)).toBe("Porter");
  expect(names.get(id["west porter"]!)).toBe("Porter (West)");
  expect(names.get(id["east usher"]!)).toBe("Usher (East)");
  expect(names.get(id["west usher"]!)).toBe("Usher (West)");

  const live = await loadPositionNames(t.db, { deleted: false });
  expect(live.has(id["west porter"]!)).toBe(false);
  expect(live.get(id["east porter"]!)).toBe("Porter");
});

it("says it wherever an audience is written, with only one of them chosen", async () => {
  const chosen = [id["east warden"]!, id["east scribe"]!];
  const audience = {
    accountTypeIds: [],
    groupIds: [],
    positionIds: chosen,
    memberIds: [],
  };
  expect(await audienceWords(t.db, audience)).toBe("Scribe, Warden (East)");
  expect(
    await audienceNames(t.db, [{ id: "f", shownTo: "some", audience }]),
  ).toEqual({ f: "Warden (East) and Scribe" });
  const calendar = {
    audience: chosen.map((positionId) => ({
      accountTypeId: null,
      groupId: null,
      positionId,
      memberId: null,
    })),
  };
  expect((await calendarWords(t.db, [calendar]))(calendar)).toBe(
    "Warden (East), Scribe",
  );
  // Still true once the other one is gone.
  await t.db
    .update(positions)
    .set({ deletedAt: new Date("2027-01-02T00:00:00Z") })
    .where(inArray(positions.id, [id["west warden"]!]));
  expect(await audienceWords(t.db, audience)).toBe("Scribe, Warden");
});
