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
  INVITATION_MOVED_KIND,
  NOTICE_KIND,
  pendingEmailOf,
  pendingEmailsBut,
} from "../email-change.ts";
import { TWO_STEP_RESET_KIND } from "../email/two-step-reset.ts";
import { INVITE_EMAIL_KIND } from "../invitations.ts";
import { ownerAddresses } from "../meter-alerts.ts";

type Leaving = { id: string; accountId: string | null };

/**
 * Every address HQ has known them by, in lower case: their own, their
 * account's, the Google calendar they connected, the ones a change of email was
 * from or to, and wherever HQ emailed them alone.
 */
async function everyAddressOf(
  tx: Database,
  member: Leaving,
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
    const { email, oldEmail, newEmail, to } = payload as Record<
      string,
      unknown
    >;
    for (const a of [email, oldEmail, newEmail, to]) {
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
        ...[
          CONFIRM_KIND,
          NOTICE_KIND,
          CHANGED_KIND,
          INVITATION_MOVED_KIND,
          TWO_STEP_RESET_KIND,
        ].map((kind) => like(emailSends.jobKey, `${kind}:${member.id}:%`)),
      ),
    )) {
    add(address);
  }
  return [...found];
}

/**
 * The addresses HQ has known them by, for clearing its records of them. One on
 * somebody else's record is that person's.
 */
export async function addressesOf(
  tx: Database,
  member: Leaving,
): Promise<string[]> {
  const list = await everyAddressOf(tx, member);
  if (!list.length) return [];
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
 * are changing to. Someone who left may have used one too. The record of
 * anyone else who has left needs nothing.
 */
async function addressesStillNeeded(
  tx: Database,
  leaving: Leaving,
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
    ...contactAddresses(settings),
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
    ...(await positionAccounts(tx)).map((p) => p.email),
  ];
  return new Set(
    found.flatMap((a) => (a?.includes("@") ? a.trim().toLowerCase() : [])),
  );
}

/**
 * Where people write to the chapter: the hosting setting the About page and
 * the privacy notice give, and where replies to HQ's emails go.
 */
const contactAddresses = (settings: { contactEmail: string | null }) => [
  process.env.CHAPTER_CONTACT_EMAIL ?? null,
  settings.contactEmail,
];

const positionAccounts = (db: Database) =>
  db
    .select({ email: positions.accountEmail, name: positions.name })
    .from(positions)
    .where(isNull(positions.deletedAt))
    .orderBy(positions.name);

/** What else an address of someone leaving is, so Google keeps sharing with it. */
export type KeptAddress =
  { as: "contact" } | { as: "advisor" } | { as: "position"; name: string };

export type KeptCalendars = {
  /** How many of their addresses keep their calendars. */
  emails: number;
  why: KeptAddress[];
};

/** Which addresses of someone leaving keep their calendars, where that can be changed, and why. */
export async function whatIsKept(
  db: Database,
  leaving: Leaving,
): Promise<KeptCalendars> {
  const theirs = new Set(await everyAddressOf(db, leaving));
  const contacts = contactAddresses(await getChapterSettings(db));
  const { advisor } = await ownerAddresses(db);
  const uses: [string | null, KeptAddress][] = [
    ...contacts.map((a): [string | null, KeptAddress] => [
      a,
      { as: "contact" },
    ]),
    ...advisor.map((a): [string, KeptAddress] => [a, { as: "advisor" }]),
    ...(await positionAccounts(db)).map((p): [string | null, KeptAddress] => [
      p.email,
      { as: "position", name: p.name },
    ]),
  ];
  const kept = uses.flatMap(([address, why]) => {
    const email = address?.trim().toLowerCase();
    return email && theirs.has(email) ? [{ email, why }] : [];
  });
  return {
    emails: new Set(kept.map((k) => k.email)).size,
    // Each reason once, though both contact addresses can be theirs.
    why: kept
      .map((k) => k.why)
      .filter((w, i, all) => w.as !== "contact" || all[i - 1]?.as !== w.as),
  };
}

/**
 * The addresses of someone leaving that Google may still share the chapter's
 * calendars with, and that nobody still here needs.
 */
export async function addressesToStopSharing(
  tx: Database,
  leaving: Leaving,
): Promise<string[]> {
  const theirs = await everyAddressOf(tx, leaving);
  if (!theirs.length) return [];
  const needed = await addressesStillNeeded(tx, leaving);
  return theirs.filter((a) => !needed.has(a));
}
