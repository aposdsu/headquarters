import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { audienceReader } from "./audience.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  emailSends,
  googleConnections,
  groupEmailAudiences,
  groupEmails,
  groupEmailSkipped,
  groups,
  members,
  outbox,
  positions,
  savedFilters,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { filterMembers } from "./members/filter-members.ts";
import { memberInitials, memberName, shownFirstName } from "./members/name.ts";
import { filterSchema, listSavedFilters } from "./members/saved-filters.ts";
import { can, type Access } from "./permissions/check.ts";
import { termForToday } from "./terms.ts";

// The email an officer sends to a chosen group: who an audience covers, what
// was sent and to whom it couldn't go. Sending is in actions/group-email.ts,
// and each copy in email/group-email.ts.

const GROUP_EMAIL_KEY = "group-email:";
export const groupEmailKey = (id: string) => GROUP_EMAIL_KEY + id;

const ids = z.array(z.uuid()).max(200).default([]);

/** Who it's for: any mix of account types, groups and positions, and one saved filter. */
export const groupAudience = z.object({
  accountTypeIds: ids,
  groupIds: ids,
  positionIds: ids,
  savedFilterId: z.uuid().nullish(),
});
export type GroupAudience = z.input<typeof groupAudience>;

/** A member an audience covers. */
export type Covered = {
  id: string;
  name: string;
  initials: string;
  firstName: string;
  email: string | null;
  bounced: boolean;
};

/** Why a member can't be sent a copy. */
export type SkipReason = "bounces" | "no-email";

/** Who of those covered gets a copy, and who is left out and why. */
export function whoGetsIt(covered: Covered[]) {
  const to: (Covered & { email: string })[] = [];
  const skipped: (Covered & { reason: SkipReason })[] = [];
  for (const m of covered) {
    if (!m.email) skipped.push({ ...m, reason: "no-email" });
    else if (m.bounced) skipped.push({ ...m, reason: "bounces" });
    else to.push({ ...m, email: m.email });
  }
  return { to, skipped };
}

async function allowed(db: Database, access: Access) {
  return (
    can(access, "email-a-group") && (await isOn(db, "group-email", access))
  );
}

/**
 * Everyone the audience covers now, each once, removed members left out. A
 * saved filter is read as the officer's own, as their Membership table shows
 * it; one that isn't theirs covers nobody.
 */
export async function coveredMembers(
  db: Database,
  access: Access,
  audience: GroupAudience,
): Promise<Covered[]> {
  const a = groupAudience.parse(audience);
  const reach = await audienceReader(db, (await termForToday(db))?.id ?? null);
  const found = new Set(reach(a));
  if (a.savedFilterId) {
    const saved = (await listSavedFilters(db, access)).find(
      (f) => f.id === a.savedFilterId,
    );
    if (saved) {
      for (const id of await filterMembers(
        db,
        access,
        filterSchema.parse(saved.filter),
      )) {
        found.add(id);
      }
    }
  }
  if (found.size === 0) return [];
  const rows = await db
    .select({
      id: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
      bouncedAt: members.emailBouncedAt,
    })
    .from(members)
    .where(and(inArray(members.id, [...found]), isNull(members.removedAt)));
  return rows
    .map((r) => ({
      id: r.id,
      name: memberName(r),
      initials: memberInitials(r),
      firstName: shownFirstName(r),
      email: r.email,
      bounced: r.bouncedAt !== null,
    }))
    .sort((x, y) => x.name.localeCompare(y.name));
}

export type Recipient = { name: string; firstName: string; email: string };

/**
 * How many an audience covers now, who in it won't get a copy because their
 * email bounces or they have none, and the first few who will, for the
 * preview.
 */
export async function groupEmailPreview(
  db: Database,
  access: Access,
  audience: GroupAudience,
): Promise<{
  count: number;
  bounced: { memberId: string; name: string }[];
  noEmail: { memberId: string; name: string }[];
  sample: Recipient[];
}> {
  if (!(await allowed(db, access)))
    return { count: 0, bounced: [], noEmail: [], sample: [] };
  const covered = await coveredMembers(db, access, audience);
  const { to, skipped } = whoGetsIt(covered);
  const left = (reason: SkipReason) =>
    skipped
      .filter((m) => m.reason === reason)
      .map((m) => ({ memberId: m.id, name: m.name }));
  return {
    count: covered.length,
    bounced: left("bounces"),
    noEmail: left("no-email"),
    // ponytail: the preview steps through these only; more never helps.
    sample: to
      .slice(0, 20)
      .map(({ name, firstName, email }) => ({ name, firstName, email })),
  };
}

/** What New email needs: the picker's rows, and who it comes from and goes back to. */
export async function groupEmailForm(db: Database, access: Access) {
  const [choices, settings, [me]] = await Promise.all([
    groupEmailChoices(db, access),
    getChapterSettings(db),
    db
      .select({
        firstName: members.firstName,
        preferredFirstName: members.preferredFirstName,
        lastName: members.lastName,
        email: members.email,
      })
      .from(members)
      .where(eq(members.id, access.memberId)),
  ]);
  return {
    choices,
    app: appName(settings),
    /** The name each copy comes from, as sending sets it. */
    fromName: settings.senderName ?? appName(settings),
    sendingEmail: settings.sendingEmail,
    sender: {
      name: memberName(me!),
      firstName: shownFirstName(me!),
      email: me!.email ?? "",
    },
  };
}
export type GroupEmailFormData = Awaited<ReturnType<typeof groupEmailForm>>;

/** One of the picker's rows: a saved filter, account type, group or position, with how many it covers now. */
export type GroupChoice = {
  id: string;
  kind: "saved-filter" | "account-type" | "group" | "position";
  name: string;
  members: number;
  /** For an account type: the types that build on it, which it includes. */
  includes: string[];
};

/** What the officer can send to, in the picker's order. */
export async function groupEmailChoices(
  db: Database,
  access: Access,
): Promise<GroupChoice[]> {
  const reach = await audienceReader(db, (await termForToday(db))?.id ?? null);
  const none = { accountTypeIds: [], groupIds: [], positionIds: [] };
  const saved = await Promise.all(
    (await listSavedFilters(db, access)).map(async (f) => ({
      id: f.id,
      kind: "saved-filter" as const,
      name: f.name,
      members: (await filterMembers(db, access, filterSchema.parse(f.filter)))
        .length,
      includes: [],
    })),
  );
  const types = await db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      pluralName: accountTypes.pluralName,
      buildsOnId: accountTypes.buildsOnId,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
  const builtOn = (id: string): string[] =>
    types
      .filter((t) => t.buildsOnId === id)
      .flatMap((t) => [t.pluralName || t.name, ...builtOn(t.id)]);
  const liveGroups = await db
    .select({ id: groups.id, name: groups.name })
    .from(groups)
    .where(isNull(groups.deletedAt))
    .orderBy(asc(groups.name));
  const livePositions = await db
    .select({ id: positions.id, name: positions.name })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(and(isNull(positions.deletedAt), isNull(groups.deletedAt)))
    .orderBy(asc(positions.name));
  return [
    ...saved,
    ...types.map((t) => ({
      id: t.id,
      kind: "account-type" as const,
      name: t.pluralName || t.name,
      members: reach({ ...none, accountTypeIds: [t.id] }).length,
      includes: builtOn(t.id),
    })),
    ...liveGroups.map((g) => ({
      id: g.id,
      kind: "group" as const,
      name: g.name,
      members: reach({ ...none, groupIds: [g.id] }).length,
      includes: [],
    })),
    ...livePositions.map((p) => ({
      id: p.id,
      kind: "position" as const,
      name: p.name,
      members: reach({ ...none, positionIds: [p.id] }).length,
      includes: [],
    })),
  ];
}

/** The names of who each email went to, in the picker's order, by email id. */
export async function audienceNames(
  db: Database,
  emailIds: string[],
): Promise<Map<string, string[]>> {
  const names = new Map<string, string[]>(emailIds.map((id) => [id, []]));
  if (emailIds.length === 0) return names;
  const filters = await db
    .select({ id: groupEmails.id, name: savedFilters.name })
    .from(groupEmails)
    .innerJoin(savedFilters, eq(savedFilters.id, groupEmails.savedFilterId))
    .where(inArray(groupEmails.id, emailIds));
  for (const f of filters) names.get(f.id)!.push(f.name);
  const rows = await db
    .select({
      emailId: groupEmailAudiences.groupEmailId,
      type: accountTypes.pluralName,
      typeName: accountTypes.name,
      group: groups.name,
      position: positions.name,
    })
    .from(groupEmailAudiences)
    .leftJoin(
      accountTypes,
      eq(accountTypes.id, groupEmailAudiences.accountTypeId),
    )
    .leftJoin(groups, eq(groups.id, groupEmailAudiences.groupId))
    .leftJoin(positions, eq(positions.id, groupEmailAudiences.positionId))
    .where(inArray(groupEmailAudiences.groupEmailId, emailIds));
  const order = (r: (typeof rows)[number]) =>
    r.typeName !== null ? 0 : r.group !== null ? 1 : 2;
  for (const r of [...rows].sort((x, y) => order(x) - order(y))) {
    const name = r.type || r.typeName || r.group || r.position;
    if (name) names.get(r.emailId)!.push(name);
  }
  return names;
}

/** How many copies of each email have gone out, by email id. */
async function sentCounts(db: Database, emailIds: string[]) {
  if (emailIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ jobKey: emailSends.jobKey, sent: count() })
    .from(emailSends)
    .where(
      and(
        inArray(emailSends.jobKey, emailIds.map(groupEmailKey)),
        isNotNull(emailSends.sentAt),
      ),
    )
    .groupBy(emailSends.jobKey);
  return new Map(
    rows.map((r) => [r.jobKey.slice(GROUP_EMAIL_KEY.length), r.sent]),
  );
}

/** How many members each email left out for having no email, by email id. */
async function noEmailCounts(db: Database, emailIds: string[]) {
  if (emailIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ id: groupEmailSkipped.groupEmailId, skipped: count() })
    .from(groupEmailSkipped)
    .where(
      and(
        inArray(groupEmailSkipped.groupEmailId, emailIds),
        eq(groupEmailSkipped.reason, "no-email"),
      ),
    )
    .groupBy(groupEmailSkipped.groupEmailId);
  return new Map(rows.map((r) => [r.id, r.skipped]));
}

export type SentEmail = {
  id: string;
  subject: string;
  sentAt: Date;
  sentBy: { name: string; initials: string } | null;
  to: string[];
  /** Copies to send, and how many have gone. */
  recipients: number;
  sent: number;
  /**
   * Its job isn't done yet. Not `sent < recipients`: the job leaves out
   * anyone removed or newly bouncing since Send was pressed, so the count
   * may never catch up.
   */
  sending: boolean;
  /** Members left out because their email bounces or they have none. */
  skippedCount: number;
};

/** Every group email the chapter has sent, whoever sent it, newest first. */
export async function listGroupEmails(
  db: Database,
  access: Access,
): Promise<SentEmail[]> {
  return (await allowed(db, access)) ? sentEmails(db) : [];
}

/** The emails sent, or the one with this id. */
async function sentEmails(db: Database, id?: string): Promise<SentEmail[]> {
  const rows = await db
    .select({
      id: groupEmails.id,
      subject: groupEmails.subject,
      sentAt: groupEmails.sentAt,
      recipients: groupEmails.recipientCount,
      bounced: groupEmails.skippedBounced,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      queued: outbox.id,
      doneAt: outbox.doneAt,
    })
    .from(groupEmails)
    .leftJoin(members, eq(members.id, groupEmails.sentByMemberId))
    .leftJoin(
      outbox,
      eq(outbox.key, sql`${GROUP_EMAIL_KEY} || ${groupEmails.id}`),
    )
    .where(id ? eq(groupEmails.id, id) : undefined)
    .orderBy(desc(groupEmails.sentAt), desc(groupEmails.id));
  const emailIds = rows.map((r) => r.id);
  const [to, sent, noEmail] = await Promise.all([
    audienceNames(db, emailIds),
    sentCounts(db, emailIds),
    noEmailCounts(db, emailIds),
  ]);
  return rows.map((r) => {
    // Empty when the sender's account was deleted.
    const sender =
      r.firstName === null
        ? null
        : { ...r, firstName: r.firstName, lastName: r.lastName ?? "" };
    return {
      id: r.id,
      subject: r.subject,
      sentAt: r.sentAt,
      sentBy: sender && {
        name: memberName(sender),
        initials: memberInitials(sender),
      },
      to: to.get(r.id)!,
      recipients: r.recipients,
      sent: sent.get(r.id) ?? 0,
      sending: r.queued !== null && r.doneAt === null,
      skippedCount: r.bounced + (noEmail.get(r.id) ?? 0),
    };
  });
}

const emailToday = (m: {
  email: string | null;
  bouncedAt: Date | null;
}): SkipReason | "works" =>
  !m.email ? "no-email" : m.bouncedAt ? "bounces" : "works";

export type GroupEmailPage = SentEmail & {
  body: string;
  /** Where replies go: the sender's email. */
  replyTo: string | null;
  /** Gmail's daily limit held the rest until then. */
  heldUntil: Date | null;
  /** The sending account's Google connection is broken. */
  cantSend: boolean;
  /** Who was left out when it was sent, whatever has changed since. */
  skipped: {
    memberId: string;
    name: string;
    initials: string;
    email: string | null;
    reason: SkipReason;
    /** Whether they could be emailed today. */
    now: SkipReason | "works";
  }[];
};

/**
 * One email for its page, or null when it isn't there or the viewer may not
 * see group emails.
 */
export async function getGroupEmail(
  db: Database,
  access: Access,
  id: string,
): Promise<GroupEmailPage | null> {
  if (!(await allowed(db, access))) return null;
  const [email] = await sentEmails(db, id);
  if (!email) return null;
  const [row] = await db
    .select({
      body: groupEmails.body,
      replyTo: members.email,
    })
    .from(groupEmails)
    .leftJoin(members, eq(members.id, groupEmails.sentByMemberId))
    .where(eq(groupEmails.id, id));
  const skipped = await db
    .select({
      memberId: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
      bouncedAt: members.emailBouncedAt,
      reason: groupEmailSkipped.reason,
    })
    .from(groupEmailSkipped)
    .innerJoin(members, eq(members.id, groupEmailSkipped.memberId))
    .where(eq(groupEmailSkipped.groupEmailId, id));
  const [held] = await db
    .select({ until: emailSends.heldUntil })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.jobKey, groupEmailKey(id)),
        isNull(emailSends.sentAt),
        isNotNull(emailSends.heldUntil),
      ),
    )
    .limit(1);
  const [broken] = await db
    .select({ at: googleConnections.brokenAt })
    .from(googleConnections)
    .where(
      and(
        eq(googleConnections.account, "sending"),
        isNotNull(googleConnections.brokenAt),
      ),
    );
  const heldUntil = held?.until && held.until > now() ? held.until : null;
  return {
    ...email,
    body: row!.body,
    replyTo: row!.replyTo,
    heldUntil,
    cantSend: email.sent < email.recipients && !!broken,
    skipped: skipped
      .map((m) => ({
        memberId: m.memberId,
        name: memberName(m),
        initials: memberInitials(m),
        email: m.email,
        reason: m.reason as SkipReason,
        now: emailToday(m),
      }))
      .sort((x, y) => x.name.localeCompare(y.name)),
  };
}
