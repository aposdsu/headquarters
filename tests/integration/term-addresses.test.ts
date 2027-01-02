import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTerm, deleteTerm, updateTerm } from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, featureSwitches, members, terms } from "@/server/db/schema.ts";
import { listMoneyTerms } from "@/server/dues.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// A term's address is given when the term is made and never changes after.

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  pinClock(new Date("2027-02-10T20:00:00Z"));
  clearSwitchCache();
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "chapter-setup", state: "everyone" });
  const [admin] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Lee", email: "ada@example.test" })
    .returning();
  await t.db.insert(admins).values({ memberId: admin!.id });
  actor = { memberId: admin!.id };
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

async function make(name: string, startsOn: string, endsOn: string) {
  const r = await createTerm(t.db, actor, { name, startsOn, endsOn });
  if (!r.ok) throw new Error(`could not make ${name}: ${r.error}`);
  return (await t.db.select().from(terms)).find((x) => x.name === name)!.id;
}
const addressOf = async (id: string) =>
  (await listMoneyTerms(t.db)).find((x) => x.id === id)?.slug;

it("Confirm a newer term keeps its address when the older term of the same name is renamed", async () => {
  const older = await make("Spring 2027", "2027-01-19", "2027-05-14");
  const newer = await make("Spring-2027", "2027-08-23", "2027-12-17");
  const before = await addressOf(newer);
  expect(await addressOf(older)).toBe("spring-2027");
  expect(before).not.toBe("spring-2027");

  const renamed = await updateTerm(t.db, actor, {
    termId: older,
    name: "Winter 2027",
  });
  expect(renamed.ok).toBe(true);

  expect(await addressOf(newer)).toBe(before);
  expect(await addressOf(older)).toBe("spring-2027");
});

it("Confirm a newer term keeps its address when the older term of the same name is deleted", async () => {
  const older = await make("Spring 2027", "2027-01-19", "2027-05-14");
  const newer = await make("Spring-2027", "2027-08-23", "2027-12-17");
  const before = await addressOf(newer);

  expect((await deleteTerm(t.db, actor, { termId: older })).ok).toBe(true);

  expect(await addressOf(newer)).toBe(before);
});

it("Confirm a term with no stored address keeps its plain one when a newer term with a similar name is made", async () => {
  const [older] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
    })
    .returning();
  const newer = await make("Spring-2027", "2027-08-23", "2027-12-17");

  expect(await addressOf(older!.id)).toBe("spring-2027");
  expect(await addressOf(newer)).not.toBe("spring-2027");
});
