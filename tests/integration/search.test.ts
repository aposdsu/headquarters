import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, profileFields } from "@/server/db/schema.ts";
import { seed, seedAccountTypes, seedMembers } from "@/server/db/seed.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { rank, search, SEARCH_TYPES } from "@/server/search.ts";
import { createTestDb } from "../support/db.ts";

// Search against the made-up chapter, on a day in Fall 2026.
let t: Awaited<ReturnType<typeof createTestDb>>;
const [avery, , , riley, , , taylor] = seedMembers;
const find = async (
  who: { id: string },
  q: string,
  more: Partial<Parameters<typeof search>[2]> = {},
) =>
  search(t.db, await loadAccess(t.db, who.id), {
    q,
    types: SEARCH_TYPES,
    ...more,
  });
const labels = async (...args: Parameters<typeof find>) =>
  (await find(...args)).flatMap((g) => g.rows.map((r) => r.label));

beforeAll(async () => {
  t = await createTestDb();
  await seed(t.db);
  pinClock(new Date("2026-12-10T20:00:00Z"));
});
afterAll(async () => {
  unpinClock();
  await t.close();
});

describe("search", () => {
  it("finds General by the names the chapter's settings go by", async () => {
    const [admin] = await t.db.select().from(admins);
    for (const q of ["settings", "chapter settings"]) {
      const rows = (await find({ id: admin.memberId }, q)).flatMap(
        (g) => g.rows,
      );
      expect(
        rows.find((r) => r.href === "/settings/chapter/general"),
      ).toMatchObject({ label: "General", detail: "Settings › Chapter" });
    }
  });

  it("finds a member by email without sending the email", async () => {
    const groups = await find(taylor, "jamie.chen");
    const membersGroup = groups.find((g) => g.type === "members")!;
    expect(membersGroup.rows.map((r) => r.label)).toEqual(["Jamie Chen"]);
    expect(JSON.stringify(groups)).not.toContain("@example.test");
  });

  it("matches an email only where the searcher may see it", async () => {
    const hide = (visibility: string) =>
      t.db
        .update(profileFields)
        .set({ visibility })
        .where(eq(profileFields.key, "email"));
    await hide("private");
    try {
      // A hidden email can't be guessed through search; the name still finds them.
      expect(
        await labels(taylor, "jamie.chen", { types: ["members"] }),
      ).toEqual([]);
      expect(await labels(taylor, "jamie", { types: ["members"] })).toEqual([
        "Jamie Chen",
      ]);
      // Officers who manage the roster see every field.
      expect(await labels(riley, "jamie.chen", { types: ["members"] })).toEqual(
        ["Jamie Chen"],
      );
    } finally {
      await hide("everyone");
    }
  });

  it("shows this term's status and filters by it", async () => {
    const [m] = await find(taylor, "okafor", { types: ["members"] });
    expect(m.rows[0]).toMatchObject({ label: "Sam Okafor", detail: "Active" });
    const none = await find(taylor, "okafor", {
      types: ["members"],
      status: seedAccountTypes.alumni.id,
    });
    expect(none[0].total).toBe(0);
  });

  it("leaves out officer and admin pages for a member without permission", async () => {
    expect(await labels(taylor, "audit log")).toEqual([]);
    expect(await labels(riley, "audit log")).toEqual(["Audit log"]);
    expect(await labels(taylor, "tasks")).toEqual(["Requirements"]);
    expect(await labels(avery, "tasks")).toEqual([
      "Requirements",
      "Manage requirements",
    ]);
  });

  it("never finds Feature switches", async () => {
    expect(await labels(riley, "switches")).toEqual([]);
  });

  it("takes wildcards literally", async () => {
    expect(await labels(riley, "%")).toEqual([]);
  });

  it("ranks exact names, then word starts, then the rest", () => {
    expect(rank(["Requirements"], "requirements")).toBe(0);
    expect(rank(["Manage requirements"], "requirements")).toBe(1);
    expect(rank(["Prerequirements"], "requirements")).toBe(2);
  });

  it("sorts A–Z on request", async () => {
    expect(await labels(avery, "requirements", { sort: "az" })).toEqual([
      "Manage requirements",
      "Requirements",
    ]);
  });
});
