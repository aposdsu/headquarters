import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, featureSwitches, members, terms } from "@/server/db/schema.ts";
import { listMoneyTerms } from "@/server/dues.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { loadToDo } from "@/server/term-to-do.ts";
import { createTestDb } from "../support/db.ts";

// Two terms whose names differ only in punctuation must not share an address.

let t: Awaited<ReturnType<typeof createTestDb>>;
let older: string;
let newer: string;
let adminId: string;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  pinClock(new Date("2027-02-10T20:00:00Z"));
  clearSwitchCache();
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values(
      ["dues", "budgets"].map((name) => ({ name, state: "everyone" as const })),
    );
  const [first, second] = await t.db
    .insert(terms)
    .values([
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
      { name: "Spring-2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
    ])
    .returning();
  [older, newer] = [first!.id, second!.id];
  const [admin] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Lee", email: "ada@example.test" })
    .returning();
  adminId = admin!.id;
  await t.db.insert(admins).values({ memberId: adminId });
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("Confirm two terms whose names differ only in punctuation each get their own address, the older keeping the plain one", async () => {
  const listed = await listMoneyTerms(t.db);
  const slugOf = (id: string) => listed.find((x) => x.id === id)!.slug;
  expect(slugOf(older)).toBe("spring-2027");
  expect(slugOf(newer)).not.toBe(slugOf(older));
  expect(slugOf(newer)).toBeTruthy();
  // The same address each time it's asked.
  expect((await listMoneyTerms(t.db)).map((x) => x.slug)).toEqual(
    listed.map((x) => x.slug),
  );
});

it("Confirm a term with no lookalike keeps its plain address", async () => {
  await t.db
    .insert(terms)
    .values({
      name: "Fall 2028",
      startsOn: "2028-08-23",
      endsOn: "2028-12-17",
    });
  const listed = await listMoneyTerms(t.db);
  expect(listed.find((x) => x.name === "Fall 2028")!.slug).toBe("fall-2028");
});

it("Confirm the to-do list's Set dues link for the later of two lookalike terms opens that term", async () => {
  const access = (await loadAccess(t.db, adminId))!;
  const listed = await listMoneyTerms(t.db);
  const links: (string | undefined)[] = [];
  for (const id of [older, newer]) {
    const term = listed.find((x) => x.id === id)!;
    const rows = await loadToDo(t.db, access, term, "started");
    const dues = rows.find((r) => r.title === "Set dues");
    expect(dues?.href).toBe(`/money/dues/${term.slug}`);
    links.push(dues?.href);
  }
  expect(links[0]).not.toBe(links[1]);
});
