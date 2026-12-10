import type { Database } from "./index.ts";
import { accounts, members, signInMethods } from "./schema.ts";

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

/** The made-up password every seeded account signs in with. Never a real one. */
export const SEED_PASSWORD = "made-up-password-for-the-seeded-chapter";

// SEED_PASSWORD hashed once with Better Auth's hashPassword. A fresh hash
// would use a new salt each run and the seed would differ between databases.
const SEED_PASSWORD_HASH =
  "d3b30b88deb6d7a91486ef22e02cc046:926515bda25a6803d5af7dcfe488eea9d0a7f5b0544d20421ffb182b614e85e3da78d15dfa440408da055e83e4ce4540c036eb24cdf2f9ac1d61a88f05183c52";

/** One account per seeded member, same email, so tests can sign in as any of them. */
export const seedAccounts = seedMembers.map((m, i) => ({
  id: `seed-account-${i + 1}`,
  name: `${m.firstName} ${m.lastName}`,
  email: m.email,
}));

/** Fills an empty, migrated database with the made-up chapter, in one transaction. */
export async function seed(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(members)
      .values(seedMembers.map((m) => ({ ...m, createdAt: SEEDED_AT })));
    await tx.insert(accounts).values(
      seedAccounts.map((a) => ({
        ...a,
        createdAt: SEEDED_AT,
        updatedAt: SEEDED_AT,
      })),
    );
    await tx.insert(signInMethods).values(
      seedAccounts.map((a) => ({
        id: `${a.id}-password`,
        accountId: a.id,
        providerId: "credential",
        userId: a.id,
        password: SEED_PASSWORD_HASH,
        createdAt: SEEDED_AT,
        updatedAt: SEEDED_AT,
      })),
    );
  });
}
