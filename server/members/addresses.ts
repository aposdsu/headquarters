import { and, eq, inArray, isNull, like, ne, or, sql } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  emailSends,
  googleConnections,
  invitations,
  members,
  notifications,
  outbox,
  positions,
  signInMethods,
} from "../db/schema.ts";
import {
  CHANGED_KIND,
  CONFIRM_KIND,
  NOTICE_KIND,
  pendingEmailOf,
  pendingEmailsBut,
} from "../email-change.ts";
import { INVITE_EMAIL_KIND } from "../invitations.ts";
import { ownerAddresses } from "../meter-alerts.ts";

/**
 * Every address HQ has known them by, in lower case: their own, their
 * account's, the Google calendar they connected, the ones a change of email was
 * from or to, and wherever HQ emailed them alone. One somebody else uses now
 * is that person's.
 */
export async function addressesOf(
  tx: Database,
  member: { id: string; accountId: string | null },
): Promise<string[]> {
  const found = new Set<string>();
  const add = (address: string | null | undefined) => {
    if (address?.includes("@")) found.add(address.trim().toLowerCase());
  };
  const [own] = await tx
    .select({ email: members.email })
    .from(members)
    .where(eq(members.id, member.id));
  add(own?.email);
  add(await pendingEmailOf(tx, member.id));
  if (member.accountId) {
    for (const { email } of await tx
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, member.accountId))) {
      add(email);
    }
    for (const { id } of await tx
      .select({ id: signInMethods.accountId })
      .from(signInMethods)
      .where(eq(signInMethods.userId, member.accountId))) {
      add(id);
    }
  }
  for (const { payload } of await tx
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(sql`${outbox.payload}->>'memberId' = ${member.id}`)) {
    const { email, oldEmail, newEmail } = payload as Record<string, unknown>;
    for (const a of [email, oldEmail, newEmail]) {
      if (typeof a === "string") add(a);
    }
  }
  // Emails to them alone say where they went, so an address that was changed
  // outside HQ's own steps is found too.
  const theirJobs = [
    sql`select 'notification-email:' || ${notifications.id} from ${notifications} where ${notifications.memberId} = ${member.id}`,
    sql`select ${outbox.key} from ${outbox} where ${outbox.kind} = ${INVITE_EMAIL_KIND} and ${outbox.payload}->>'invitationId' in (select ${invitations.id}::text from ${invitations} where ${invitations.memberId} = ${member.id})`,
  ];
  for (const { address } of await tx
    .selectDistinct({ address: emailSends.address })
    .from(emailSends)
    .where(
      or(
        ...theirJobs.map((jobs) => sql`${emailSends.jobKey} in (${jobs})`),
        ...[CONFIRM_KIND, NOTICE_KIND, CHANGED_KIND].map((kind) =>
          like(emailSends.jobKey, `${kind}:${member.id}:%`),
        ),
      ),
    )) {
    add(address);
  }
  if (!found.size) return [];
  const list = [...found];
  const others = [
    ...(await tx
      .select({ address: sql<string>`lower(${members.email})` })
      .from(members)
      .where(
        and(
          ne(members.id, member.id),
          inArray(sql`lower(${members.email})`, list),
        ),
      )),
    ...(await tx
      .select({ address: sql<string>`lower(${accounts.email})` })
      .from(accounts)
      .where(
        and(
          member.accountId ? ne(accounts.id, member.accountId) : undefined,
          inArray(sql`lower(${accounts.email})`, list),
        ),
      )),
  ].map((o) => o.address);
  return list.filter((a) => !others.includes(a));
}

/**
 * Addresses that HQ, the chapter or a current member still uses, in lower
 * case: positions' accounts, the chapter's own addresses, the advisor's, the
 * system admin's, and everything the other members sign in with, connected or
 * are changing to. Someone who left may have used one too.
 */
async function addressesStillNeeded(
  tx: Database,
  leaving: { id: string; accountId: string | null },
): Promise<Set<string>> {
  const settings = await getChapterSettings(tx);
  const owners = await ownerAddresses(tx);
  const staying = await tx
    .select({
      email: members.email,
      accountEmail: accounts.email,
      connected: signInMethods.accountId,
    })
    .from(members)
    .leftJoin(accounts, eq(accounts.id, members.accountId))
    .leftJoin(signInMethods, eq(signInMethods.userId, accounts.id))
    .where(and(ne(members.id, leaving.id), isNull(members.removedAt)));
  const found = [
    settings.contactEmail,
    settings.sendingEmail,
    settings.calendarEmail,
    settings.filesEmail,
    ...owners.me,
    ...owners.advisor,
    ...staying.flatMap((s) => [s.email, s.accountEmail, s.connected]),
    ...(await pendingEmailsBut(tx, leaving.id)),
    ...(
      await tx
        .select({ email: googleConnections.email })
        .from(googleConnections)
    ).map((c) => c.email),
    ...(await tx.select({ email: positions.accountEmail }).from(positions)).map(
      (p) => p.email,
    ),
  ];
  return new Set(
    found.flatMap((a) => (a?.includes("@") ? a.trim().toLowerCase() : [])),
  );
}

/**
 * The addresses of someone leaving that Google may still share the chapter's
 * calendars with, and that nobody else needs.
 */
export async function addressesToStopSharing(
  tx: Database,
  leaving: { id: string; accountId: string | null },
): Promise<string[]> {
  const theirs = await addressesOf(tx, leaving);
  if (!theirs.length) return [];
  const needed = await addressesStillNeeded(tx, leaving);
  return theirs.filter((a) => !needed.has(a));
}
