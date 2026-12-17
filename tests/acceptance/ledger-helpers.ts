// Helpers for the ledger specs. Every test makes its own Treasurer and its own
// category, so parallel tests never share an entry, and entries are dated in
// 2099 so they never fall in a term another spec reads. Entries are arranged
// through the actions, so only the test about the form drives it.
import { getDb } from "../../server/db/index.ts";
import { addEntry } from "../../server/actions/ledger.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";

export { THIS_TERM, makeMember, tag };

/** A member with a sign-in whose grants are "Manage the ledger" (and "Download CSVs" unless `download` is false), this term. */
export async function makeLedgerKeeper(
  lastName: string,
  { download = true }: { download?: boolean } = {},
) {
  const db = getDb();
  const keeper = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Ledger ${tag()}` })
    .returning({ id: roles.id });
  const permissions = [
    "manage-the-ledger",
    ...(download ? ["download-csvs"] : []),
  ];
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: keeper.id });
  return keeper;
}

/** Records one entry as `actor`. `category` is made if it doesn't exist yet. */
export async function arrangeEntry(
  actor: { id: string },
  entry: {
    direction: "in" | "out";
    date: string;
    amount: string;
    category: string;
    note: string;
  },
) {
  const r = await addEntry(getDb(), { memberId: actor.id }, entry);
  if (!r.ok) throw new Error(`Adding an entry failed: ${JSON.stringify(r)}`);
}
