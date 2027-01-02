import { defaultPermissions, type Permission } from "../permissions/list.ts";
import { CHAIR_ROW, FINISHED_ROW, TREASURER_ROW } from "../setup.ts";
import { termSlug } from "../../lib/term-dates.ts";
import type { Database } from "./index.ts";
import {
  accounts,
  accountTypes,
  admins,
  chapterSettings,
  featureSwitchAudience,
  featureSwitches,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  signInMethods,
  terms,
  TESTERS_GROUP_ID,
} from "./schema.ts";

// The same made-up chapter every time: fixed ids and fixed times, never the
// clock or random values, so screenshots and tests see identical data. The one
// thing that moves is how long the current term lasts, and only when the caller
// says what day it is (see seedTermsOn).
// Every address uses example.test, which can't receive mail.

const SEEDED_AT = new Date("2026-08-24T16:00:00Z");

export const seedMembers = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    firstName: "Avery",
    lastName: "Lin",
    email: "avery.lin@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    firstName: "Jordan",
    lastName: "Reyes",
    email: "jordan.reyes@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    firstName: "Sam",
    lastName: "Okafor",
    email: "sam.okafor@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    firstName: "Riley",
    lastName: "Nguyen",
    email: "riley.nguyen@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    firstName: "Morgan",
    lastName: "Diaz",
    email: "morgan.diaz@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000006",
    firstName: "Casey",
    lastName: "Patel",
    email: "casey.patel@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000007",
    firstName: "Taylor",
    lastName: "Brooks",
    email: "taylor.brooks@example.test",
  },
  {
    id: "00000000-0000-4000-8000-000000000008",
    firstName: "Jamie",
    lastName: "Chen",
    email: "jamie.chen@example.test",
  },
] as const;

const [avery, jordan, sam, riley, morgan, casey, taylor, jamie] = seedMembers;

/** A fixed uuid: `kind` tells the tables apart, `n` counts within one. */
function fixedId(kind: number, n: number): string {
  return `${kind.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

// Fall 2026 is the current term on the seed date and around December 2026.
export const seedTerms = {
  spring2026: {
    id: fixedId(1, 1),
    name: "Spring 2026",
    startsOn: "2026-01-20",
    endsOn: "2026-05-15",
    requirementsStartOn: "2026-01-20",
    isCurrent: false,
  },
  fall2026: {
    id: fixedId(1, 2),
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    requirementsStartOn: "2026-08-24",
    isCurrent: true,
  },
  spring2027: {
    id: fixedId(1, 3),
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    requirementsStartOn: "2027-01-19",
    isCurrent: false,
  },
};

/** The "YYYY-MM-DD" date that many days after another. */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The seeded terms for a chapter seeded on `today`. From Fall 2026's last day
 * on, it lasts until a week after today, so there is always a current term; the
 * next term moves back when the two would overlap.
 */
export function seedTermsOn(today: string): typeof seedTerms {
  const { spring2026, fall2026, spring2027 } = seedTerms;
  if (today < fall2026.endsOn) return seedTerms;
  const endsOn = addDays(today, 7);
  return {
    spring2026,
    fall2026: { ...fall2026, endsOn },
    spring2027:
      endsOn < spring2027.startsOn
        ? spring2027
        : {
            ...spring2027,
            startsOn: addDays(endsOn, 32),
            endsOn: addDays(endsOn, 147),
            requirementsStartOn: addDays(endsOn, 32),
          },
  };
}

export const seedAccountTypes = {
  pnm: {
    id: fixedId(2, 1),
    name: "Potential New Member",
    pluralName: "PNMs",
    sortOrder: 1,
    buildsOnId: null,
  },
  active: {
    id: fixedId(2, 2),
    name: "Active",
    pluralName: "Actives",
    sortOrder: 2,
    buildsOnId: fixedId(2, 1),
  },
  associate: {
    id: fixedId(2, 3),
    name: "Associate",
    pluralName: "Associates",
    sortOrder: 3,
    buildsOnId: null,
  },
  alumni: {
    id: fixedId(2, 4),
    name: "Alumni",
    pluralName: "Alumni",
    sortOrder: 4,
    buildsOnId: null,
  },
};

export const seedGroups = {
  executiveBoard: {
    id: fixedId(3, 1),
    name: "Executive Board",
    isExecutiveBoard: true,
  },
  service: {
    id: fixedId(3, 2),
    name: "Service Committee",
    isExecutiveBoard: false,
  },
  // Its position is called "President", but the group has no grants.
  alumni: {
    id: fixedId(3, 3),
    name: "Alumni Association",
    isExecutiveBoard: false,
  },
};

export const seedPositions = {
  president: {
    id: fixedId(4, 1),
    groupId: seedGroups.executiveBoard.id,
    name: "President",
  },
  treasurer: {
    id: fixedId(4, 2),
    groupId: seedGroups.executiveBoard.id,
    name: "Treasurer",
  },
  serviceChair: {
    id: fixedId(4, 3),
    groupId: seedGroups.service.id,
    name: "Service Chair",
  },
  // In the Testers group, which the migration creates.
  tester: { id: fixedId(4, 5), groupId: TESTERS_GROUP_ID, name: "Tester" },
  alumniPresident: {
    id: fixedId(4, 4),
    groupId: seedGroups.alumni.id,
    name: "President",
  },
};

const role = (n: number, name: string, permissions: Permission[]) => ({
  id: fixedId(5, n),
  name,
  permissions,
});

export const seedRoles = {
  executiveBoard: role(
    1,
    "Executive board",
    defaultPermissions("executive-board"),
  ),
  chair: role(2, "Chair", defaultPermissions("chair")),
  eventOrganiser: role(
    3,
    "Event organiser",
    defaultPermissions("event-organiser"),
  ),
  treasurer: role(4, "Treasurer money", defaultPermissions("treasurer")),
  members: role(5, "Members", ["suggest-events"]),
};

/** The made-up password every seeded account signs in with. Never a real one. */
export const SEED_PASSWORD = "made-up-password-for-the-seeded-chapter";

// SEED_PASSWORD hashed once with Better Auth's hashPassword. A fresh hash
// would use a new salt each run and the seed would differ between databases.
const SEED_PASSWORD_HASH =
  "d3b30b88deb6d7a91486ef22e02cc046:926515bda25a6803d5af7dcfe488eea9d0a7f5b0544d20421ffb182b614e85e3da78d15dfa440408da055e83e4ce4540c036eb24cdf2f9ac1d61a88f05183c52";

/** One account per seeded member, same email, so tests can sign in as any of them. */
export const seedAccounts = seedMembers.map((m, i) => ({
  id: `seed-account-${i + 1}`,
  name: `${m.firstName} ${m.lastName}`,
  email: m.email,
}));

/**
 * Fills an empty, migrated database with the made-up chapter, in one
 * transaction. In Fall 2026: Avery is President and Jordan Treasurer on the
 * executive board, Sam is Service Chair, Riley is an admin, Taylor is the
 * Alumni Association's "President" (no grants), and Jamie, a Potential New
 * Member, holds Event organiser by name. Morgan was President last term and
 * Casey is next term's. Sam is also a Tester, and calendar reading is on for
 * the Testers group. Pass today's date in the chapter's time zone to keep the
 * current term covering it; without it the terms are always the same.
 */
export async function seed(
  db: Database,
  { today }: { today?: string } = {},
): Promise<void> {
  const seededTerms = today ? seedTermsOn(today) : seedTerms;
  const { spring2026, fall2026, spring2027 } = seededTerms;
  await db.transaction(async (tx) => {
    await tx.insert(accounts).values(
      seedAccounts.map((a) => ({
        ...a,
        createdAt: SEEDED_AT,
        updatedAt: SEEDED_AT,
      })),
    );
    await tx.insert(signInMethods).values(
      seedAccounts.map((a) => ({
        id: `${a.id}-password`,
        accountId: a.id,
        providerId: "credential",
        userId: a.id,
        password: SEED_PASSWORD_HASH,
        createdAt: SEEDED_AT,
        updatedAt: SEEDED_AT,
      })),
    );
    await tx.insert(members).values(
      seedMembers.map((m, i) => ({
        ...m,
        accountId: seedAccounts[i].id,
        createdAt: SEEDED_AT,
      })),
    );

    // The made-up chapter is on Pacific time, and already set up: its roles
    // and grants are below, so nothing asks to set it up again.
    await tx.insert(chapterSettings).values([
      { name: "timeZone", value: "America/Los_Angeles" },
      // The chapter's name as the test servers' CHAPTER_NAME has it, so the
      // pages made in advance and the saved name agree.
      { name: "name", value: "APO" },
      { name: FINISHED_ROW, value: SEEDED_AT.toISOString() },
      { name: TREASURER_ROW, value: seedPositions.treasurer.id },
      { name: "venmoAccount", value: "@chapter-store" },
      { name: CHAIR_ROW, value: seedRoles.chair.id },
    ]);
    await tx
      .insert(terms)
      .values(
        Object.values(seededTerms).map((t) => ({
          ...t,
          slug: termSlug(t.name),
        })),
      );
    await tx.insert(accountTypes).values(Object.values(seedAccountTypes));
    const { pnm, active, alumni } = seedAccountTypes;
    await tx.insert(memberAccountTypes).values(
      seedMembers.map((m) => ({
        memberId: m.id,
        termId: fall2026.id,
        accountTypeId:
          m === jamie ? pnm.id : m === taylor ? alumni.id : active.id,
      })),
    );

    await tx.insert(groups).values(Object.values(seedGroups));
    await tx.insert(positions).values(Object.values(seedPositions));
    const { president, treasurer, serviceChair, alumniPresident, tester } =
      seedPositions;
    await tx.insert(positionHolders).values([
      { positionId: president.id, memberId: morgan.id, termId: spring2026.id },
      { positionId: president.id, memberId: avery.id, termId: fall2026.id },
      { positionId: treasurer.id, memberId: jordan.id, termId: fall2026.id },
      { positionId: serviceChair.id, memberId: sam.id, termId: fall2026.id },
      {
        positionId: alumniPresident.id,
        memberId: taylor.id,
        termId: fall2026.id,
      },
      { positionId: president.id, memberId: casey.id, termId: spring2027.id },
      { positionId: tester.id, memberId: sam.id, termId: fall2026.id },
    ]);

    // The migrations make HQ's starter roles; the seed's own, with fixed ids
    // tests can name, take their place.
    await tx.delete(roles);
    await tx
      .insert(roles)
      .values(Object.values(seedRoles).map(({ id, name }) => ({ id, name })));
    await tx
      .insert(rolePermissions)
      .values(
        Object.values(seedRoles).flatMap((r) =>
          r.permissions.map((permission) => ({ roleId: r.id, permission })),
        ),
      );
    const at = { createdAt: SEEDED_AT };
    const exec = seedRoles.executiveBoard.id;
    await tx.insert(grants).values([
      // The executive board's starter role, every term.
      {
        id: fixedId(6, 1),
        roleId: exec,
        termId: spring2026.id,
        groupId: seedGroups.executiveBoard.id,
        ...at,
      },
      {
        id: fixedId(6, 2),
        roleId: exec,
        termId: fall2026.id,
        groupId: seedGroups.executiveBoard.id,
        ...at,
      },
      {
        id: fixedId(6, 3),
        roleId: exec,
        termId: spring2027.id,
        groupId: seedGroups.executiveBoard.id,
        ...at,
      },
      // One of each other kind, this term.
      {
        id: fixedId(6, 4),
        roleId: seedRoles.treasurer.id,
        termId: fall2026.id,
        positionId: treasurer.id,
        ...at,
      },
      {
        id: fixedId(6, 5),
        roleId: seedRoles.chair.id,
        termId: fall2026.id,
        positionId: serviceChair.id,
        ...at,
      },
      {
        id: fixedId(6, 6),
        roleId: seedRoles.members.id,
        termId: fall2026.id,
        accountTypeId: active.id,
        ...at,
      },
      {
        id: fixedId(6, 7),
        roleId: seedRoles.eventOrganiser.id,
        termId: fall2026.id,
        memberId: jamie.id,
        ...at,
      },
    ]);
    await tx.insert(admins).values({ memberId: riley.id, addedAt: SEEDED_AT });

    // Calendar reading is being tested: on for the Testers group only.
    await tx.insert(featureSwitches).values({
      name: "calendar-reading",
      state: "some",
      changedAt: SEEDED_AT,
    });
    await tx.insert(featureSwitchAudience).values({
      id: fixedId(7, 1),
      switchName: "calendar-reading",
      groupId: TESTERS_GROUP_ID,
    });
  });
}
