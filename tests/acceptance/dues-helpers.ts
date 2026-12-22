// Helpers for the dues specs. Every test makes its own account type, members
// and Treasurer in the e2e database, with names no other test uses, so
// parallel tests never share anything. Dues are arranged through the actions,
// so only the test about setting dues drives that form.
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { addFee, setDues } from "../../server/actions/dues.ts";
import {
  accountTypes,
  grants,
  rolePermissions,
  roles,
  tasks,
} from "../../server/db/schema.ts";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";

export { THIS_TERM, makeAccountType, makeMember, tag };

/** A member with a sign-in whose only grant is "Manage dues and fees", this term. */
export async function makeTreasurer(lastName: string) {
  const db = getDb();
  const treasurer = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Dues ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-dues-and-fees" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: treasurer.id });
  return treasurer;
}

/** Sets this term's dues for one account type, as `actor` (a Treasurer). */
export async function arrangeDues(
  actor: { id: string },
  accountTypeId: string,
  amount: string,
) {
  const r = await setDues(
    getDb(),
    { memberId: actor.id },
    {
      termId: THIS_TERM,
      dueOn: "2099-03-19",
      amounts: [{ accountTypeId, amount }],
    },
  );
  if (!r.ok) throw new Error(`Setting dues failed: ${JSON.stringify(r)}`);
}

/** A fee for these members, as `actor` (a Treasurer). Returns the fee's id. */
export async function arrangeFee(
  actor: { id: string },
  fee: { name: string; amount: string; dueOn?: string; memberIds: string[] },
) {
  const r = await addFee(getDb(), { memberId: actor.id }, fee);
  if (!r.ok) throw new Error(`Adding a fee failed: ${JSON.stringify(r)}`);
  return r.data.id;
}

/**
 * An account type with its plural name, building on another when given, since
 * the dues screens use both names ("Same as Active", "from Actives").
 */
export async function makeNamedType(
  name: string,
  plural: string,
  buildsOnId?: string,
) {
  const [row] = await getDb()
    .insert(accountTypes)
    .values({ name, pluralName: plural, buildsOnId })
    .returning({ id: accountTypes.id });
  return { id: row!.id, name, plural };
}

/**
 * This term's one dues task, which saving any type's dues creates or updates.
 * The whole database shares it, so no test asserts its counts.
 */
export async function duesTaskId() {
  const [task] = await getDb()
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.duesTermId, THIS_TERM));
  if (!task) throw new Error("This term has no dues task; set dues first.");
  return task.id;
}
