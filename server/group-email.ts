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
import { reachedLine } from "../lib/included-types.ts";
import { audienceReader, heldThroughBreaks, typesInOrder } from "./audience.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import type { Database } from "./db/index.ts";
import {
  emailSends,
  groupEmailAudiences,
  groupEmails,
  groupEmailSkipped,
  groups,
  members,
  outbox,
  positions,
  savedFilters,
} from "./db/schema.ts";
import { emailLimit } from "./email/limit.ts";
import { isOn } from "./features/check.ts";
import { googleAddress } from "./google/accounts.ts";
import { loadGoogleStatus } from "./google/status.ts";
import { cannotWork, notSetUp } from "./google/warning.ts";
import { filterMembers } from "./members/filter-members.ts";
import { memberInitials, memberName, shownFirstName } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { filterSchema, listSavedFilters } from "./members/saved-filters.ts";
import { can, type Access } from "./permissions/check.ts";
import { loadPositionNames } from "./position-names.ts";
import { allIn, mapIn } from "./in-turn.ts";

// The email an officer sends to a chosen group: who an audience covers, what
// was sent and to whom it couldn't go. Sending is in actions/group-email.ts,
// and each copy in email/group-email.ts.

export const GROUP_EMAIL_KEY = "group-email:";
export const groupEmailKey = (id: string) => GROUP_EMAIL_KEY + id;

const ids = z.array(z.uuid()).max(200).default([]);

/** The audience: any mix of account types, groups and positions, and one saved filter. */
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
  const reach = await audienceReader(db, ...(await heldThroughBreaks(db)));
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
  const [choices, settings, [me]] = await allIn(db, [
    async () => groupEmailChoices(db, access),
    async () => getChapterSettings(db),
    async () =>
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
    sendingEmail: googleAddress("sending"),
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
  /** A position's group, since two groups can each have a President. */
  group?: string;
  /** What the email calls it: a position with its group where others share its name. */
  called: string;
  members: number;
  /** For an account type: the types it builds on, nearest first. */
  chain: string[];
};

/** What the officer can send to, in the picker's order. */
export async function groupEmailChoices(
  db: Database,
  access: Access,
): Promise<GroupChoice[]> {
  const reach = await audienceReader(db, ...(await heldThroughBreaks(db)));
  const none = { accountTypeIds: [], groupIds: [], positionIds: [] };
  const saved = await mapIn(
    db,
    await listSavedFilters(db, access),
    async (f) => ({
      id: f.id,
      kind: "saved-filter" as const,
      name: f.name,
      called: f.name,
      members: (await filterMembers(db, access, filterSchema.parse(f.filter)))
        .length,
      chain: [],
    }),
  );
  const types = (await typesInOrder(db)).filter((t) => !t.deleted);
  const liveGroups = await db
    .select({ id: groups.id, name: groups.name })
    .from(groups)
    .where(isNull(groups.deletedAt))
    .orderBy(asc(groups.name));
  const livePositions = await db
    .select({ id: positions.id, name: positions.name, group: groups.name })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(and(isNull(positions.deletedAt), isNull(groups.deletedAt)))
    .orderBy(asc(positions.name), asc(groups.name));
  const called = await loadPositionNames(db);
  return [
    ...saved,
    ...types.map((t) => ({
      id: t.id,
      kind: "account-type" as const,
      name: t.plural,
      called: t.plural,
      members: reach({ ...none, accountTypeIds: [t.id] }).length,
      chain: t.chain,
    })),
    ...liveGroups.map((g) => ({
      id: g.id,
      kind: "group" as const,
      name: g.name,
      called: g.name,
      members: reach({ ...none, groupIds: [g.id] }).length,
      chain: [],
    })),
    ...livePositions.map((p) => ({
      id: p.id,
      kind: "position" as const,
      name: p.name,
      group: p.group,
      called: called.get(p.id)!,
      members: reach({ ...none, positionIds: [p.id] }).length,
      chain: [],
    })),
  ];
}

/**
 * Who each email reached, by email id: "PNMs, Actives, Associates and 3
 * more". What was chosen, then the account types a chosen one brings with it,
 * since the email itself says this to an Active who gets one for PNMs.
 */
export async function audienceLines(
  db: Database,
  emailIds: string[],
): Promise<Map<string, string>> {
  if (emailIds.length === 0) return new Map();
  const types = await typesInOrder(db);
  const filters = await db
    .select({ id: groupEmails.id, name: savedFilters.name })
    .from(groupEmails)
    .innerJoin(savedFilters, eq(savedFilters.id, groupEmails.savedFilterId))
    .where(inArray(groupEmails.id, emailIds));
  const called = await loadPositionNames(db);
  const rows = await db
    .select({
      emailId: groupEmailAudiences.groupEmailId,
      typeId: groupEmailAudiences.accountTypeId,
      group: groups.name,
      positionId: groupEmailAudiences.positionId,
    })
    .from(groupEmailAudiences)
    .leftJoin(groups, eq(groups.id, groupEmailAudiences.groupId))
    .where(inArray(groupEmailAudiences.groupEmailId, emailIds));
  return new Map(
    emailIds.map((id) => {
      const mine = rows.filter((r) => r.emailId === id);
      return [
        id,
        reachedLine(
          types,
          mine.flatMap((r) => r.typeId ?? []),
          [
            ...filters.filter((f) => f.id === id).map((f) => f.name),
            ...mine.flatMap((r) => r.group ?? []),
            ...mine.flatMap((r) => called.get(r.positionId ?? "") ?? []),
          ],
        ),
      ];
    }),
  );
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
  /** "PNMs, Actives, Associates and 3 more": who it reached. */
  to: string;
  /** Copies to send, and how many have gone. */
  recipients: number;
  sent: number;
  /**
   * Some of its jobs aren't done yet. Not `sent < recipients`: they leave out
   * anyone removed or newly bouncing since Send was pressed, so the count
   * may never catch up.
   */
  sending: boolean;
  /** Members left out because their email bounces or they have none. */
  skippedCount: number;
};

/** The group emails the chapter has sent, whoever sent them, newest first: all of them, or a part. */
export async function listGroupEmails(
  db: Database,
  access: Access,
  part?: { limit: number; offset: number },
): Promise<SentEmail[]> {
  return (await allowed(db, access)) ? sentEmails(db, part) : [];
}

/** How many group emails the chapter has sent. */
export async function countGroupEmails(
  db: Database,
  access: Access,
): Promise<number> {
  return (await allowed(db, access)) ? db.$count(groupEmails) : 0;
}

/** The emails sent, a part of them, or the one with this id. */
async function sentEmails(
  db: Database,
  { id, limit, offset }: { id?: string; limit?: number; offset?: number } = {},
): Promise<SentEmail[]> {
  const rows = await db
    .select({
      id: groupEmails.id,
      subject: groupEmails.subject,
      sentAt: groupEmails.sentAt,
      recipients: groupEmails.recipientCount,
      skipped: sql<number>`${groupEmails.skippedBounced} + ${groupEmails.skippedNoEmail}`,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      // Any of its batches.
      sending: sql<boolean>`exists (
        select 1 from ${outbox}
        where ${outbox.doneAt} is null and ${outbox.kind} = 'group-email'
          and ${outbox.payload}->>'id' = ${groupEmails.id}::text
      )`,
    })
    .from(groupEmails)
    .leftJoin(members, eq(members.id, groupEmails.sentByMemberId))
    .where(id ? eq(groupEmails.id, id) : undefined)
    .orderBy(desc(groupEmails.sentAt), desc(groupEmails.id))
    .limit(limit ?? Number.MAX_SAFE_INTEGER)
    .offset(offset ?? 0);
  const emailIds = rows.map((r) => r.id);
  const [to, sent] = await allIn(db, [
    async () => audienceLines(db, emailIds),
    async () => sentCounts(db, emailIds),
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
      sending: r.sending,
      skippedCount: r.skipped,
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
  /**
   * Gmail takes no more email for now: when HQ asks again, which may have
   * passed. Null while the sending account can't be used at all.
   */
  heldUntil: Date | null;
  /** The sending account was connected and can't be used now. */
  cantSend: boolean;
  /**
   * Who was left out when it was sent, except anyone who has left the chapter
   * since, so it can hold fewer than `skippedCount`.
   */
  skipped: {
    memberId: string;
    name: string;
    initials: string;
    photoUrl: string | null;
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
  const [email] = await sentEmails(db, { id });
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
    .where(
      and(eq(groupEmailSkipped.groupEmailId, id), isNull(members.removedAt)),
    );
  const photos = await loadPhotoUrls(
    db,
    skipped.map((m) => m.memberId),
    "small",
  );
  const { sending } = await loadGoogleStatus(db);
  const stopped = notSetUp(sending) || cannotWork(sending);
  const held = email.sending && !stopped ? await emailLimit(db) : null;
  return {
    ...email,
    body: row!.body,
    replyTo: row!.replyTo,
    heldUntil: held?.nextTry ?? null,
    cantSend: email.sent < email.recipients && stopped,
    skipped: skipped
      .map((m) => ({
        memberId: m.memberId,
        name: memberName(m),
        initials: memberInitials(m),
        photoUrl: photos.get(m.memberId) ?? null,
        email: m.email,
        reason: m.reason as SkipReason,
        now: emailToday(m),
      }))
      .sort((x, y) => x.name.localeCompare(y.name)),
  };
}
