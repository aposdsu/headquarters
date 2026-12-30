import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { systemAdminName } from "../lib/system-admin-name.ts";
import type { ActionResult } from "./actions/define.ts";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { systemAdmins } from "./db/schema.ts";
import {
  EMAIL_LINK_HOURS,
  queueSystemAdminLinkEmail,
} from "./email/system-admin-link.ts";
import { queueSystemAdminSignInEmail } from "./email/system-admin-sign-in.ts";
import { transactionThenDeliver } from "./jobs/outbox.ts";
import { appUrl } from "./jobs/qstash.ts";
import { forgetWrongPasswords } from "./sign-in-limits.ts";

// A system admin changing their own email, from Your account. The new address
// gets a link and the old one a notice; the email changes only once the link
// is opened, which proves the new address works before it's the only way in.
// Nobody changes another system admin's email: they're removed and added again.

const NOT_AN_ADDRESS = "Enter an email address, like name@example.com.";
const ALREADY_YOURS = "That's already your email.";
const TAKEN = "Another system admin uses that email.";

const input = z
  .object({ email: z.string().trim().toLowerCase().pipe(z.email()) })
  .strict();

const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

const refused = (message: string): ActionResult<never> => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { email: [message] },
});

/** Sends the link to the new address and the notice to the old one. */
export async function requestOwnEmailChange(
  db: Database,
  by: string,
  raw: unknown,
): Promise<ActionResult<{ email: string }>> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return refused(NOT_AN_ADDRESS);
  const { email } = parsed.data;
  return transactionThenDeliver(db, async (tx) => {
    // The same turn as adding and removing, so two can't take one address.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('last-system-admin'))`,
    );
    const [me] = await tx
      .select({
        email: systemAdmins.email,
        firstName: systemAdmins.firstName,
        lastName: systemAdmins.lastName,
      })
      .from(systemAdmins)
      .where(eq(systemAdmins.id, by));
    if (!me) return { ok: false, error: "not-signed-in" } as const;
    if (me.email.toLowerCase() === email) return refused(ALREADY_YOURS);
    const [taken] = await tx
      .select({ id: systemAdmins.id })
      .from(systemAdmins)
      .where(sql`lower(${systemAdmins.email}) = ${email}`);
    if (taken) return refused(TAKEN);

    const at = now();
    const token = randomBytes(32).toString("base64url");
    await tx
      .update(systemAdmins)
      .set({
        pendingEmail: email,
        pendingEmailHash: hashOf(token),
        pendingEmailExpiresAt: new Date(
          at.getTime() + EMAIL_LINK_HOURS * 60 * 60 * 1000,
        ),
        updatedAt: at,
      })
      .where(eq(systemAdmins.id, by));
    await queueSystemAdminLinkEmail(tx, {
      what: "email",
      to: email,
      firstName: me.firstName,
      url: appUrl(`/system/new-email/${token}`),
    });
    await queueSystemAdminSignInEmail(tx, {
      news: "email-change",
      firstName: me.firstName,
      by: null,
      about: email,
      to: me.email,
    });
    const name = systemAdminName(me);
    await recordAudit(
      tx,
      { systemAdmin: name },
      {
        action: "system-admins.ask-email-change",
        summary: "Asked to change their email",
        recordType: "system-admin",
        recordId: by,
        recordName: name,
      },
      at,
    );
    return { ok: true, data: { email } } as const;
  });
}

export type NewEmailAnswer = { ok: true; email: string } | { ok: false };

/**
 * The link was opened: the pending address becomes the one they sign in with.
 * An old, used or unknown link changes nothing.
 */
export async function openNewEmail(
  db: Database,
  token: string,
): Promise<NewEmailAnswer> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false };
  return transactionThenDeliver(db, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('last-system-admin'))`,
    );
    const at = now();
    const [row] = await tx
      .select({
        id: systemAdmins.id,
        email: systemAdmins.email,
        pending: systemAdmins.pendingEmail,
        firstName: systemAdmins.firstName,
        lastName: systemAdmins.lastName,
      })
      .from(systemAdmins)
      .where(
        and(
          eq(systemAdmins.pendingEmailHash, hashOf(token)),
          gt(systemAdmins.pendingEmailExpiresAt, at),
        ),
      );
    if (!row?.pending) return { ok: false } as const;
    const [taken] = await tx
      .select({ id: systemAdmins.id })
      .from(systemAdmins)
      .where(sql`lower(${systemAdmins.email}) = ${row.pending}`);
    if (taken) return { ok: false } as const;
    await tx
      .update(systemAdmins)
      .set({
        email: row.pending,
        // Better Auth's own copy of the name, which the email stands in for.
        name: row.firstName ? systemAdminName(row) : row.pending,
        pendingEmail: null,
        pendingEmailHash: null,
        pendingEmailExpiresAt: null,
        updatedAt: at,
      })
      .where(eq(systemAdmins.id, row.id));
    await forgetWrongPasswords(tx, row.email, "system");
    const name = systemAdminName({ ...row, email: row.pending });
    await recordAudit(
      tx,
      { systemAdmin: name },
      {
        action: "system-admins.change-email",
        summary: "Changed their email",
        recordType: "system-admin",
        recordId: row.id,
        recordName: name,
      },
      at,
    );
    return { ok: true, email: row.pending } as const;
  });
}

/** The address a change is waiting on, while its link still works. */
export async function pendingEmailOf(
  db: Database,
  id: string,
): Promise<string | null> {
  const [row] = await db
    .select({
      pending: systemAdmins.pendingEmail,
      until: systemAdmins.pendingEmailExpiresAt,
    })
    .from(systemAdmins)
    .where(eq(systemAdmins.id, id));
  return row?.pending && row.until && row.until > now() ? row.pending : null;
}
