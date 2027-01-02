import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { admins, invitations, members } from "../db/schema.ts";
import { emailOwner, newLink, queueInvitationEmail } from "../invitations.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { tellAdminMade } from "../notifications/admin-made.ts";
import { selfGrantRefusal } from "../permissions/self-grant.ts";
import {
  defineAction,
  defineSystemAction,
  InvalidInput,
  NotFound,
  type AuditEntry,
} from "./define.ts";
import { refuseDeleted } from "./not-deleted.ts";

// The admin role: every permission, given by name to one person, with no
// term, so hand-overs and the end of a term never touch it. Admins give it
// on the Permissions page; the system admin gives it on its Admins page,
// which is how a new chapter gets its first admins.

const input = z.object({ memberId: z.uuid() }).strict();
type Changed = { id: string; name: string; changed: boolean };

async function nameOf(tx: Database, memberId: string) {
  const [m] = await tx
    .select(memberNameColumns)
    .from(members)
    .where(eq(members.id, memberId));
  if (!m) throw new NotFound("That member");
  return memberName(m);
}

/** Someone already an admin stays as they are, so a repeated add changes nothing. */
async function give(
  tx: Database,
  memberId: string,
  by: { memberId: string } | { systemAdmin: string | null },
): Promise<Changed> {
  await refuseDeleted(tx, [memberId]);
  const name = await nameOf(tx, memberId);
  const made = await tx
    .insert(admins)
    .values({
      memberId,
      ...("memberId" in by
        ? { addedByMemberId: by.memberId }
        : { addedBySystemAdmin: by.systemAdmin }),
    })
    .onConflictDoNothing()
    .returning({ memberId: admins.memberId });
  const changed = made.length > 0;
  if (changed) await tellAdminMade(tx, memberId, by);
  return { id: memberId, name, changed };
}

async function take(tx: Database, memberId: string): Promise<Changed> {
  const name = await nameOf(tx, memberId);
  const gone = await tx
    .delete(admins)
    .where(eq(admins.memberId, memberId))
    .returning({ memberId: admins.memberId });
  if (!gone.length) throw new NotFound("That admin");
  return { id: memberId, name, changed: true };
}

const audit =
  (summary: string) =>
  (_input: unknown, m: Changed): AuditEntry | null =>
    m.changed
      ? { summary, recordType: "member", recordId: m.id, recordName: m.name }
      : null;

const GAVE = "Gave the admin role";
const REMOVED = "Removed the admin role";

export const addAdmin = defineAction({
  name: "admins.add",
  input,
  permission: "assign-roles",
  feature: "roles-and-grants",
  permissionGiversCheck: true,
  assignsRoles: true,
  run: async ({ tx, actor, input }) => {
    if (input.memberId === actor.memberId) {
      throw new InvalidInput("", selfGrantRefusal.admin);
    }
    return give(tx, input.memberId, { memberId: actor.memberId });
  },
  audit: audit(GAVE),
});

export const removeAdmin = defineAction({
  name: "admins.remove",
  input,
  permission: "assign-roles",
  feature: "roles-and-grants",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  assignsRoles: true,
  run: ({ tx, input }) => take(tx, input.memberId),
  audit: audit(REMOVED),
});

export const addAdminAsSystemAdmin = defineSystemAction({
  name: "admins.add",
  input,
  permissionGiversCheck: true,
  run: ({ tx, input, by }) => give(tx, input.memberId, { systemAdmin: by }),
  audit: audit(GAVE),
});

export const removeAdminAsSystemAdmin = defineSystemAction({
  name: "admins.remove",
  input,
  lastAdminCheck: true,
  run: ({ tx, input }) => take(tx, input.memberId),
  audit: audit(REMOVED),
});

const personName = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter their ${what}.`)
    .max(50, `Keep their ${what} to 50 characters or fewer.`);

const invitee = z
  .object({
    // The new member's id, made once by the form, so a double submit or a
    // retry invites once.
    id: z.uuid().optional(),
    firstName: personName("first name"),
    lastName: personName("last name"),
    email: z
      .string()
      .trim()
      .max(254, "Enter an email address, like name@example.com.")
      .pipe(z.email("Enter an email address, like name@example.com.")),
  })
  .strict();

type Invited = { id: string; name: string; email: string; sent: boolean };

/**
 * Invites someone who isn't a member yet to join as an admin, at any time:
 * the first admin of a new copy, or another later. Accepting the invitation
 * makes them an admin, added by this system admin. As with the recovery
 * command's first member they get no status, since a new copy has no terms
 * or statuses yet; an admin gives them one.
 */
export const inviteAdminAsSystemAdmin = defineSystemAction({
  name: "admins.invite",
  input: invitee,
  permissionGiversCheck: true,
  run: async ({ tx, input, by }): Promise<Invited> => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select({ ...memberNameColumns, invitationId: invitations.id })
      .from(members)
      .leftJoin(invitations, eq(invitations.memberId, members.id))
      .where(eq(members.id, id));
    if (existing) {
      // A retry of an invitation that already went out. An id that belongs
      // to someone else isn't one.
      if (
        !existing.invitationId ||
        existing.firstName !== input.firstName ||
        existing.lastName !== input.lastName
      ) {
        throw new InvalidInput("id", "That id belongs to another member.");
      }
      return {
        id,
        name: memberName(existing),
        email: input.email,
        sent: false,
      };
    }
    const owner = await emailOwner(tx, input.email);
    if (owner) {
      throw new InvalidInput(
        "email",
        owner.invitationId
          ? "There's already an invitation for that email. It's on its way to them."
          : `${owner.name} already has an account with this email. Choose them with “Add an admin” instead.`,
      );
    }
    const [member] = await tx
      .insert(members)
      .values({
        id,
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
      })
      .returning(memberNameColumns);
    const { token, columns } = newLink(null);
    const [invitation] = await tx
      .insert(invitations)
      // Empty when the system admin's name isn't known: still an admin's.
      .values({ memberId: id, ...columns, adminBySystemAdmin: by ?? "" })
      .returning({ id: invitations.id });
    await queueInvitationEmail(tx, invitation!.id, token);
    return { id, name: memberName(member!), email: input.email, sent: true };
  },
  audit: (_input, m) =>
    m.sent
      ? {
          summary: "Invited them to join as an admin",
          recordType: "member",
          recordId: m.id,
          recordName: m.name,
        }
      : null,
});
