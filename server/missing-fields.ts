import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { resolveTargets } from "../lib/targets.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  accountTypes,
  memberAccountTypes,
  members,
  profileAnswers,
  requirementTargets,
} from "./db/schema.ts";
import { formerType } from "./former-status.ts";
import {
  memberNameColumns,
  shownFirstNameSql,
  toMemberName,
} from "./members/name.ts";
import { rosterVisibility } from "./members/roster.ts";
import { filledInOnboarding } from "./onboarding.ts";
import { can, type Access } from "./permissions/check.ts";
import {
  listProfileFields,
  profileViewer,
  type ProfileField,
} from "./profile-fields.ts";
import { chapterTypes } from "./requirements.ts";
import { termForToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

// Whose profile is missing something the chapter asks every member for, and
// whose email bounces. Only the names of fields leave here, never an answer.

export type AskedField = { id: string; name: string };

/** Someone in either list. */
export type ProfileToFix = {
  memberId: string;
  name: string;
  initials: string;
  accountType: string | null;
};

export type ProfilesToFix = {
  /** By name, each with the fields they're missing in profile order. */
  missing: (ProfileToFix & {
    /** "Mar 12", or null for never. */
    lastSignedIn: string | null;
    fields: AskedField[];
  })[];
  /** By name. The address is null when the viewer may not see it. */
  bounces: (ProfileToFix & { email: string | null; bouncedOn: string })[];
  /** The plural name of the status whose fields aren't looked at, or null. */
  leftOut: string | null;
};

/** Whether someone may see whose profile needs fixing. */
export const seesProfilesToFix = (access: Access) =>
  can(access, "view-reports") && can(access, "edit-member-details");

/** The words Membership's columns use for these two. */
const SHORT_NAMES: Record<string, string> = { phone: "Phone", email: "Email" };

/** Phone and email, and whatever else onboarding won't let a new member skip. */
const isAsked = (f: ProfileField) =>
  f.key === "phone" || f.key === "email" || filledInOnboarding(f);

/**
 * The status the chapter has stopped asking for anything: Alumni, unless its
 * members still have something to do for a requirement this term (a required 0
 * asks for nothing).
 */
async function finishedStatus(
  db: Database,
  termId: string,
): Promise<{ id: string; pluralName: string } | null> {
  const alumni = await formerType(db);
  if (!alumni) return null;
  const [types, targets] = await allIn(db, [
    async () => chapterTypes(db),
    async () =>
      db
        .select()
        .from(requirementTargets)
        .where(eq(requirementTargets.termId, termId)),
  ]);
  const owes = [...Map.groupBy(targets, (t) => t.requirementId).values()].some(
    (own) =>
      resolveTargets(
        types,
        new Map(own.map((t) => [t.accountTypeId, t.amount])),
      ).some((t) => t.accountTypeId === alumni.id && (t.amount ?? 0) > 0),
  );
  return owes
    ? null
    : { id: alumni.id, pluralName: alumni.pluralName || alumni.name };
}

/**
 * Everyone still in the chapter, by name, with the fields they're missing, and
 * the status whose missing fields Reports leaves out. With `only`, just that
 * member is read.
 */
async function readProfiles(db: Database, only?: string) {
  const [allFields, term] = await allIn(db, [
    async () => listProfileFields(db),
    async () => termForToday(db),
  ]);
  const asked = allFields.filter(isAsked).map((f) => ({
    id: f.id,
    key: f.key,
    name: SHORT_NAMES[f.key ?? ""] ?? f.name,
  }));
  const [finished, rows, answers] = await allIn(db, [
    async () => (term ? finishedStatus(db, term.id) : null),
    async () =>
      db
        .select({
          ...memberNameColumns,
          phone: members.phone,
          email: members.email,
          birthdayMonth: members.birthdayMonth,
          birthdayDay: members.birthdayDay,
          bouncedAt: members.emailBouncedAt,
          lastSignedInAt: accounts.lastSignedInAt,
          accountTypeId: accountTypes.id,
          accountType: accountTypes.name,
        })
        .from(members)
        .leftJoin(accounts, eq(accounts.id, members.accountId))
        .leftJoin(
          memberAccountTypes,
          and(
            eq(memberAccountTypes.memberId, members.id),
            term ? eq(memberAccountTypes.termId, term.id) : sql`false`,
          ),
        )
        .leftJoin(
          accountTypes,
          eq(accountTypes.id, memberAccountTypes.accountTypeId),
        )
        .where(
          and(
            isNull(members.removedAt),
            only ? eq(members.id, only) : undefined,
          ),
        )
        .orderBy(
          asc(shownFirstNameSql),
          asc(members.lastName),
          asc(members.id),
        ),
    // Which answers there are, not what they say.
    async () =>
      db
        .select({
          memberId: profileAnswers.memberId,
          fieldId: profileAnswers.fieldId,
        })
        .from(profileAnswers)
        .where(
          and(
            inArray(
              profileAnswers.fieldId,
              asked.map((f) => f.id),
            ),
            sql`btrim(${profileAnswers.value}) <> ''`,
            only ? eq(profileAnswers.memberId, only) : undefined,
          ),
        ),
  ]);
  const answered = new Set(answers.map((a) => `${a.fieldId}/${a.memberId}`));
  const has = (r: (typeof rows)[number], f: (typeof asked)[number]) => {
    switch (f.key) {
      case "phone":
        return !!r.phone?.trim();
      case "email":
        return !!r.email?.trim();
      case "birthday":
        return !!(r.birthdayMonth && r.birthdayDay);
      default:
        return answered.has(`${f.id}/${r.id}`);
    }
  };
  const isFinished = (r: (typeof rows)[number]) =>
    finished !== null && r.accountTypeId === finished.id;
  return {
    asked: asked.map(({ id, name }): AskedField => ({ id, name })),
    finished,
    people: rows.map((r) => ({
      ...r,
      isFinished: isFinished(r),
      fields: asked
        .filter((f) => !has(r, f))
        .map(({ id, name }): AskedField => ({ id, name })),
    })),
  };
}

type Person = Awaited<ReturnType<typeof readProfiles>>["people"][number];

const toFix = (p: Person): ProfileToFix => {
  const { name, initials } = toMemberName(p);
  return { memberId: p.id, name, initials, accountType: p.accountType };
};

/** Whether they're in the list of missing fields. */
const isListed = (p: Person) => !p.isFinished && p.fields.length > 0;

/** The two lists, for someone `seesProfilesToFix` lets in. */
export async function loadProfilesToFix(
  db: Database,
  access: Access,
): Promise<ProfilesToFix> {
  const [{ people, finished }, sees, { timeZone }] = await allIn(db, [
    async () => readProfiles(db),
    async () => emailVisibility(db, access),
    async () => getChapterSettings(db),
  ]);
  return {
    leftOut: finished?.pluralName ?? null,
    missing: people.filter(isListed).map((p) => ({
      ...toFix(p),
      lastSignedIn:
        p.lastSignedInAt &&
        formatChapterTime(p.lastSignedInAt, timeZone, "MMM d"),
      fields: p.fields,
    })),
    bounces: people.flatMap((p) =>
      p.bouncedAt
        ? [
            {
              ...toFix(p),
              email: sees(p.id) ? p.email : null,
              bouncedOn: formatChapterTime(p.bouncedAt, timeZone, "MMM d"),
            },
          ]
        : [],
    ),
  };
}

/** Both lists as one table for a file: everyone in either, once each, by name. */
export async function profilesToFixRows(
  db: Database,
  access: Access,
): Promise<string[][]> {
  const [{ people, finished }, sees, { timeZone }] = await allIn(db, [
    async () => readProfiles(db),
    async () => emailVisibility(db, access),
    async () => getChapterSettings(db),
  ]);
  return [
    ["Member", "Email", "Missing fields", "Email bounces"],
    ...people
      .filter((p) => isListed(p) || p.bouncedAt)
      .map((p) => [
        toFix(p).name,
        (sees(p.id) && p.email) || "",
        // Blank would read as nothing missing.
        p.isFinished
          ? `Not checked, because ${finished!.pluralName} aren't included.`
          : p.fields.map((f) => f.name).join(", "),
        p.bouncedAt
          ? formatChapterTime(p.bouncedAt, timeZone, "MMM d, yyyy")
          : "",
      ]),
  ];
}

async function emailVisibility(db: Database, access: Access) {
  const sees = await rosterVisibility(db, await profileViewer(db, access));
  return (memberId: string) => sees("email", memberId);
}

/**
 * The names of what the chapter asks of this member that their profile still
 * lacks, in profile order; none once the chapter has stopped asking them.
 */
export async function ownMissingFieldNames(
  db: Database,
  memberId: string,
): Promise<string[]> {
  const { people } = await readProfiles(db, memberId);
  const own = people[0];
  return own && !own.isFinished ? own.fields.map((f) => f.name) : [];
}

/**
 * For Membership, which opens on the same people with the left-out status as a
 * filter of its own: which fields everyone is missing, that status's members
 * too. Ids and field names only, for someone `seesProfilesToFix` lets in.
 */
export async function loadMissingFields(db: Database): Promise<{
  asked: AskedField[];
  leftOutStatusId: string | null;
  /** Field ids by member id. */
  byMember: Map<string, string[]>;
}> {
  const { asked, finished, people } = await readProfiles(db);
  return {
    asked,
    leftOutStatusId: finished?.id ?? null,
    byMember: new Map(people.map((p) => [p.id, p.fields.map((f) => f.id)])),
  };
}
