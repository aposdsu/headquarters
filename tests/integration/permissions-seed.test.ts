import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { seed, seedMembers, seedRoles } from "@/server/db/seed.ts";
import {
  can,
  listPermissions,
  loadAccess,
} from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The permission check against the made-up chapter, on a day in Fall 2026.
let t: Awaited<ReturnType<typeof createTestDb>>;
const [avery, jordan, sam, riley, morgan, casey, taylor, jamie] = seedMembers;
const access = (m: { id: string }) => loadAccess(t.db, m.id);

beforeAll(async () => {
  t = await createTestDb();
  await seed(t.db);
  pinClock(new Date("2026-12-10T20:00:00Z"));
});
afterAll(async () => {
  unpinClock();
  await t.close();
});

describe("on 10 December 2026", () => {
  it("gives the executive board's President its starter role", async () => {
    const a = await access(avery);
    expect(can(a, "edit-all-calendars")).toBe(true);
    expect(can(a, "manage-dues-and-fees")).toBe(false);
    expect(
      listPermissions(a).find((p) => p.permission === "edit-all-calendars"),
    ).toMatchObject({
      sources: [{ kind: "group", roleName: "Executive board" }],
    });
  });

  it("gives the Treasurer dues through the position as well", async () => {
    const a = await access(jordan);
    expect(can(a, "manage-dues-and-fees")).toBe(true);
    expect(can(a, "view-reports")).toBe(true);
  });

  it("gives the Service Chair the Chair role and Active members suggest-events", async () => {
    const a = await access(sam);
    expect(can(a, "post-announcements")).toBe(true);
    expect(can(a, "suggest-events")).toBe(true);
    expect(can(a, "view-reports")).toBe(false);
  });

  it("gives an admin every permission", async () => {
    const a = await access(riley);
    expect(can(a, "change-permissions")).toBe(true);
    expect(
      listPermissions(a).every((p) =>
        p.sources.some((s) => s.kind === "admin"),
      ),
    ).toBe(true);
  });

  it("gives last term's and next term's Presidents nothing from the position", async () => {
    expect(can(await access(morgan), "edit-all-calendars")).toBe(false);
    expect(can(await access(casey), "edit-all-calendars")).toBe(false);
  });

  it("gives an alum called 'President' in a group with no grants nothing", async () => {
    expect(listPermissions(await access(taylor))).toEqual([]);
  });

  it("gives a member Event organiser by name", async () => {
    const a = await access(jamie);
    expect(can(a, "edit-all-calendars")).toBe(true);
    expect(can(a, "suggest-events")).toBe(false);
    expect(listPermissions(a)).toEqual([
      {
        permission: "edit-all-calendars",
        sources: [
          expect.objectContaining({
            kind: "member",
            roleId: seedRoles.eventOrganiser.id,
          }),
        ],
      },
    ]);
  });
});

it("ends the President's permissions after the term's last day, in the chapter's time zone", async () => {
  // 18 December is Fall 2026's last day; 8 am UTC on the 19th is still the 18th in California.
  pinClock(new Date("2026-12-19T07:59:00Z"));
  expect(can(await access(avery), "edit-all-calendars")).toBe(true);
  pinClock(new Date("2026-12-19T08:00:00Z"));
  expect(can(await access(avery), "edit-all-calendars")).toBe(false);
  pinClock(new Date("2026-12-10T20:00:00Z"));
});
