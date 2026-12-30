import { loadLeaders } from "./group-members.ts";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { addDays } from "../lib/term-dates.ts";
import { includesDay } from "../lib/term-changes.ts";
import type { Database } from "./db/index.ts";
import {
  grants,
  members,
  positionHolders,
  positionOverrides,
  rolePermissions,
} from "./db/schema.ts";
import type { GroupRow } from "./groups.ts";
import { loadTermAccess, type Access } from "./permissions/check.ts";
import { PERMISSIONS, type Permission } from "./permissions/list.ts";
import { hiddenPermissions } from "./permissions/offered.ts";
import { whatWillCarry } from "./term-start.ts";

// What the executive board and the Treasurer can't do in a term, once setup is
// finished. Roles and holders are recorded a term at a time, so a new term
// starts with neither, and its officers can do nothing until someone gives
// them. It goes by what they can really do, however it reaches them, so a
// chapter that gives roles another way isn't warned.

export type Who = "board" | "treasurer";

export type Gap = {
  id: string;
  name: string;
  /** It's running, about to start or marked current, so it can't wait. */
  soon: boolean;
  /** Whose positions nobody holds that term. */
  nobody: Who[];
  missing: {
    who: Who;
    /** They can do nothing beyond what every member can. */
    all: boolean;
    /** Some of them are admins, who can do everything whatever they're given. */
    admins: boolean;
    /** The ones they lack, as the Permissions page writes them. */
    permissions: string[];
  }[];
};

type TermRow = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};

/** How long before a term starts it's worth looking at. */
const DAYS_AHEAD = 30;

/** Running, marked current, or starting within DAYS_AHEAD. */
const isSoon = (term: TermRow, today: string) =>
  term.isCurrent || term.startsOn <= addDays(today, DAYS_AHEAD);

/**
 * The term today is in, and the ones coming up that are worth a look, soonest
 * first: every one that can't wait for Home, only the next for setup.
 */
function termsToCheck(
  terms: TermRow[],
  today: string,
  forHome: boolean,
): TermRow[] {
  const running = terms.find((t) => includesDay(t, today));
  const ahead = terms
    .filter((t) => t.startsOn > today)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  return [
    ...(running ? [running] : []),
    ...ahead.filter((t, i) =>
      forHome
        ? isSoon(t, today)
        : t.isCurrent || (i === 0 && (!running || isSoon(t, today))),
    ),
  ];
}

/** They can do something that isn't only given to everyone with their account type. */
const beyondMembers = (access: Access, hidden: ReadonlySet<Permission>) =>
  [...access.permissions].some(
    ([permission, sources]) =>
      !hidden.has(permission) &&
      sources.some((source) => source.kind !== "account-type"),
  );

export async function setupGaps(
  db: Database,
  {
    terms,
    today,
    groups,
    treasurerId,
    starting,
    forHome = false,
  }: {
    terms: TermRow[];
    today: string;
    groups: GroupRow[];
    treasurerId: string | undefined;
    /** The permissions finishing setup gives each of them. */
    starting: Record<Who, readonly Permission[]>;
    /** Every term that can't wait, not only the next. */
    forHome?: boolean;
  },
): Promise<Gap[]> {
  const checked = termsToCheck(terms, today, forHome);
  const leaders = await loadLeaders(db);
  const all = groups.flatMap((g) =>
    g.positions.map((p) => ({
      id: p.id,
      groupId: g.id,
      onBoard: g.isExecutiveBoard,
      // What its holders are in: its own group, and those it leads.
      inGroups: [
        g.id,
        ...[...leaders].flatMap(([led, by]) => (by === p.id ? [led] : [])),
      ],
    })),
  );
  const sides = [
    { who: "board" as const, positions: all.filter((p) => p.onBoard) },
    {
      who: "treasurer" as const,
      positions: all.filter((p) => p.id === treasurerId),
    },
  ].filter((s) => s.positions.length > 0);
  if (!checked.length || !sides.length) return [];

  const termIds = checked.map((t) => t.id);
  const positions = sides.flatMap((s) => s.positions);
  const positionIds = positions.map((p) => p.id);
  const held = await db
    .select({
      termId: positionHolders.termId,
      positionId: positionHolders.positionId,
      memberId: positionHolders.memberId,
    })
    .from(positionHolders)
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    .where(
      and(
        inArray(positionHolders.termId, termIds),
        inArray(positionHolders.positionId, positionIds),
        isNull(members.removedAt),
      ),
    );
  // Who and what will carry over by itself counts as there.
  const carrying = await whatWillCarry(db, termIds);
  for (const { to, holders } of carrying) {
    for (const holder of holders) {
      const [positionId, memberId] = holder.split(" ") as [string, string];
      if (positionIds.includes(positionId)) {
        held.push({ termId: to, positionId, memberId });
      }
    }
  }
  const accessIn = await loadTermAccess(
    db,
    termIds,
    [...new Set(held.map((h) => h.memberId))],
    carrying,
  );
  // What the positions give on their own, for a term with no holders yet.
  const given = await db
    .select({
      id: grants.id,
      termId: grants.termId,
      groupId: grants.groupId,
      positionId: grants.positionId,
      permission: rolePermissions.permission,
    })
    .from(grants)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, grants.roleId))
    .where(
      and(
        inArray(grants.termId, [...termIds, ...carrying.map((c) => c.from)]),
        eq(grants.needsApproval, false),
        or(
          inArray(
            grants.groupId,
            positions.flatMap((p) => p.inGroups),
          ),
          inArray(grants.positionId, positionIds),
        ),
      ),
    );
  const overrides = await db
    .select()
    .from(positionOverrides)
    .where(inArray(positionOverrides.positionId, positionIds));
  // One whose feature is off for everyone does nothing, so nobody lacks it.
  const hidden = await hiddenPermissions(db);
  const offered = PERMISSIONS.filter((p) => !hidden.has(p.name));

  function positionCan(
    termId: string,
    position: (typeof positions)[number],
    permission: Permission,
  ): boolean {
    const override = overrides.find(
      (o) => o.positionId === position.id && o.permission === permission,
    );
    if (override) return override.effect === "add";
    return given.some(
      (g) =>
        (g.termId === termId ||
          carrying.some((c) => c.to === termId && c.grantIds.has(g.id))) &&
        g.permission === permission &&
        (g.positionId === position.id ||
          (g.groupId !== null && position.inGroups.includes(g.groupId))),
    );
  }

  return checked.flatMap((term): Gap[] => {
    const nobody: Who[] = [];
    const missing: Gap["missing"] = [];
    for (const { who, positions: theirs } of sides) {
      const holders = held
        .filter(
          (h) =>
            h.termId === term.id && theirs.some((p) => p.id === h.positionId),
        )
        .map((h) => accessIn(term.id, h.memberId));
      if (!holders.length) nobody.push(who);
      // An admin can do everything, which says nothing about the others.
      const officers = holders.filter((a) => !a.isAdmin);
      const lacks = (permission: Permission) =>
        holders.length
          ? officers.length > 0 &&
            !officers.some((a) => a.permissions.has(permission))
          : !theirs.some((p) => positionCan(term.id, p, permission));
      const wanted = offered.filter((p) => starting[who].includes(p.name));
      const lacking = wanted.filter((p) => lacks(p.name));
      const none = lacking.length === wanted.length;
      // The Treasurer has the board's role too when their position is on it.
      const nothing =
        none &&
        (holders.length
          ? !officers.some((a) => beyondMembers(a, hidden))
          : !theirs.some((p) =>
              offered.some((q) => positionCan(term.id, p, q.name)),
            ));
      // Once a term is running, leaving some out can be the chapter's choice.
      if (none || (lacking.length && term.startsOn > today)) {
        missing.push({
          who,
          all: nothing,
          admins: officers.length > 0 && officers.length < holders.length,
          permissions: lacking.map((p) => p.label),
        });
      }
    }
    return nobody.length || missing.length
      ? [
          {
            id: term.id,
            name: term.name,
            soon: isSoon(term, today),
            nobody,
            missing,
          },
        ]
      : [];
  });
}
