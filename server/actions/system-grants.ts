import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { admins, systemGrants } from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import {
  CHANGE_FEATURE_SWITCHES,
  SEE_THE_SYSTEM_PAGE,
} from "../system-access.ts";
import { defineSystemAction, NotFound, type AuditEntry } from "./define.ts";

// What the system admin gives admins on top of the admin role: seeing the
// System page, and changing feature switches. They aren't permissions, so
// admins can't give them to themselves on the Permissions page. Only an admin
// can have one.

const person = z.object({ memberId: z.uuid() }).strict();
type Granted = { id: string; name: string; changed: boolean };

const nameOf = async (tx: Database, memberId: string) =>
  (await loadMemberNames(tx, [memberId])).get(memberId)?.name ?? "";

const recorded =
  (summary: string) =>
  (_input: unknown, g: Granted): AuditEntry | null =>
    g.changed
      ? { summary, recordType: "member", recordId: g.id, recordName: g.name }
      : null;

type Run = (args: {
  tx: Database;
  input: z.infer<typeof person>;
}) => Promise<Granted>;

/** Gives an admin a grant; anyone who isn't an admin is refused. */
const give =
  (permission: string): Run =>
  async ({ tx, input: { memberId } }) => {
    const [admin] = await tx
      .select({ memberId: admins.memberId })
      .from(admins)
      .where(eq(admins.memberId, memberId));
    if (!admin) throw new NotFound("That admin");
    const made = await tx
      .insert(systemGrants)
      .values({ memberId, permission })
      .onConflictDoNothing()
      .returning({ memberId: systemGrants.memberId });
    return {
      id: memberId,
      name: await nameOf(tx, memberId),
      changed: made.length > 0,
    };
  };

/** Takes a grant back. */
const take =
  (permission: string): Run =>
  async ({ tx, input: { memberId } }) => {
    const gone = await tx
      .delete(systemGrants)
      .where(
        and(
          eq(systemGrants.memberId, memberId),
          eq(systemGrants.permission, permission),
        ),
      )
      .returning({ memberId: systemGrants.memberId });
    return {
      id: memberId,
      name: await nameOf(tx, memberId),
      changed: gone.length > 0,
    };
  };

export const allowSwitchChangesAsSystemAdmin = defineSystemAction({
  name: "feature-switches.allow",
  input: person,
  run: give(CHANGE_FEATURE_SWITCHES),
  audit: recorded("Let them change feature switches"),
});

export const removeSwitchChangesAsSystemAdmin = defineSystemAction({
  name: "feature-switches.disallow",
  input: person,
  run: take(CHANGE_FEATURE_SWITCHES),
  audit: recorded("Stopped them changing feature switches"),
});

// Placeholder copy for the audit log, not yet worded by the designer.
export const allowSystemPageAsSystemAdmin = defineSystemAction({
  name: "system-page.allow",
  input: person,
  run: give(SEE_THE_SYSTEM_PAGE),
  audit: recorded("Let them see the System page"),
});

export const removeSystemPageAsSystemAdmin = defineSystemAction({
  name: "system-page.disallow",
  input: person,
  run: take(SEE_THE_SYSTEM_PAGE),
  audit: recorded("Stopped them seeing the System page"),
});
