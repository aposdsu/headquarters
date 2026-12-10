import type { Database } from "./index.ts";
import { members } from "./schema.ts";

// The same made-up chapter every time: fixed ids and fixed times, never the
// clock or random values, so screenshots and tests see identical data
// (docs/adr/0014). Every address uses example.test, which can't receive mail.
// Later tickets add their own records here.

const SEEDED_AT = new Date("2026-08-24T16:00:00Z");

export const seedMembers = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    firstName: "Avery",
    lastName: "Lin",
    email: "avery.lin@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    firstName: "Jordan",
    lastName: "Reyes",
    email: "jordan.reyes@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    firstName: "Sam",
    lastName: "Okafor",
    email: "sam.okafor@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    firstName: "Riley",
    lastName: "Nguyen",
    email: "riley.nguyen@example.test",
  },
] as const;

/** Fills an empty, migrated database with the made-up chapter, in one transaction. */
export async function seed(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(members)
      .values(seedMembers.map((m) => ({ ...m, createdAt: SEEDED_AT })));
  });
}
