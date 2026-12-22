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
import { can, loadAccess, type Access } from "./permissions/check.ts";
import { termForToday } from "./terms.ts";

// The email an officer sends to a chosen group: who an audience covers, what
// was sent and to whom it couldn't go. Sending is in actions/group-email.ts,
// and each copy in email/group-email.ts.

export const GROUP_EMAIL_KEY = "group-email:";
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

/** A member an audience covers who has an email to send to. */
export type Covered = {
  id: string;
  name: string;
  initials: string;
  firstName: string;
  email: string;
  bounced: boolean;
};

async function allowed(db: Database, access: Access) {
  return (
    can(access, "email-a-group") && (await isOn(db, "group-email", access))
  );
}

/**
 * Everyone the audience covers now, each once, removed members left out. A
 * saved filter is read as the officer's own, as their Membership table shows
 * it; one that isn't theirs covers nobody. Members with no email at all can't
 * be sent anything, so they aren't covered.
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
    .where(
      and(
        inArray(members.id, [...found]),
        isNull(members.removedAt),
        isNotNull(members.email),
      ),
    );
  return rows
    .map((r) => ({
      id: r.id,
      name: memberName(r),
      initials: memberInitials(r),
      firstName: shownFirstName(r),
      email: r.email!,
      bounced: r.bouncedAt !== null,
    }))
    .sort((x, y) => x.name.localeCompare(y.name));
}

export type Recipient = { name: string; firstName: string; email: string };

/**
 * How many an audience covers now, who in it won't get a copy because their
 * email bounces, and the first few who will, for the preview.
 */
export async function groupEmailPreview(
  db: Database,
  access: Access,
  audience: GroupAudience,
): Promise<{
  count: number;
  bounced: { memberId: string; name: string }[];
  sample: Recipient[];
}> {
  if (!(await allowed(db, access)))
    return { count: 0, bounced: [], sample: [] };
  const covered = await coveredMembers(db, access, audience);
  return {
    count: covered.length,
    bounced: covered
      .filter((m) => m.bounced)
      .map((m) => ({ memberId: m.id, name: m.name })),
    // ponytail: the preview steps through these only; more never helps.
    sample: covered
      .filter((m) => !m.bounced)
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
  /** Members left out because their email bounces. */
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
      skipped: groupEmails.skippedBounced,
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
  const [to, sent] = await Promise.all([
    audienceNames(db, emailIds),
    sentCounts(db, emailIds),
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
      skippedCount: r.skipped,
    };
  });
}

export type GroupEmailPage = SentEmail & {
  body: string;
  /** Where replies go: the sender's email. */
  replyTo: string | null;
  /** Gmail's daily limit held the rest until then. */
  heldUntil: Date | null;
  /** The sending account's Google connection is broken. */
  cantSend: boolean;
  skipped: {
    memberId: string;
    name: string;
    initials: string;
    email: string;
  }[];
};

/**
 * One email for its page, or null when it isn't there or the viewer may not
 * see group emails. Only the count of those skipped is kept, so the list of
 * them is worked out again: the members its audience covers now whose email
 * bounces now, with a saved filter read as its sender's.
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
      sentById: groupEmails.sentByMemberId,
      savedFilterId: groupEmails.savedFilterId,
      replyTo: members.email,
    })
    .from(groupEmails)
    .leftJoin(members, eq(members.id, groupEmails.sentByMemberId))
    .where(eq(groupEmails.id, id));
  const rows = await db
    .select()
    .from(groupEmailAudiences)
    .where(eq(groupEmailAudiences.groupEmailId, id));
  const pick = (k: "accountTypeId" | "groupId" | "positionId") =>
    rows.flatMap((r) => r[k] ?? []);
  const sender =
    email.skippedCount > 0 && row!.sentById
      ? await loadAccess(db, row!.sentById)
      : null;
  const skipped =
    email.skippedCount > 0
      ? (
          await coveredMembers(db, sender ?? access, {
            accountTypeIds: pick("accountTypeId"),
            groupIds: pick("groupId"),
            positionIds: pick("positionId"),
            savedFilterId: sender ? row!.savedFilterId : null,
          })
        )
          .filter((m) => m.bounced)
          .map((m) => ({
            memberId: m.id,
            name: m.name,
            initials: m.initials,
            email: m.email,
          }))
      : [];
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
    skipped,
  };
}
