import { loadLeaders } from "./group-members.ts";
import { and, count, desc, eq, inArray, or } from "drizzle-orm";
import { listAccountTypes } from "./account-types.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  auditLog,
  chapterSettings,
  grants,
  invitations,
  roles,
} from "./db/schema.ts";
import { listGroups, type GroupRow } from "./groups.ts";
import { loadMemberNames } from "./members/name.ts";
import {
  defaultPermissions,
  PERMISSIONS,
  type Permission,
} from "./permissions/list.ts";
import { setupGaps, type Gap } from "./setup-gaps.ts";
import {
  REVIEW_WITHIN,
  termsComingUp,
  termsWithNoStartDay,
} from "./term-notices.ts";
import type { NothingToCopy } from "./term-start.ts";
import { listTerms } from "./terms.ts";
import {
  includesDay,
  noPermissionsToday,
  officersTerm,
} from "../lib/term-changes.ts";
import { timeZoneSummary } from "../lib/time-zones.ts";
import { allIn } from "./in-turn.ts";

// The setup checklist (/setup): what a new chapter still has to set up, and
// the permissions finishing it gives. A step is done when HQ can see what it
// asks for in the database, so it ticks itself off however it was done.

/** chapter_settings rows the checklist keeps: the Treasurer position's id, and when setup was finished (ISO 8601). */
export const TREASURER_ROW = "treasurerPositionId";
/** The President position's id, which is optional. */
export const PRESIDENT_ROW = "presidentPositionId";
export const FINISHED_ROW = "setupFinishedAt";
/** chapter_settings row holding the starter Chair role's id, since admins can rename or delete roles. */
export const CHAIR_ROW = "chairRoleId";

export type StepKey =
  | "chapter"
  | "terms"
  | "account-types"
  | "groups"
  | "leaders"
  | "roles"
  | "invitations";

export type SetupStep = {
  key: StepKey;
  done: boolean;
  optional: boolean;
  /** Waiting on another step, so it can't be done yet. */
  locked: boolean;
  /** What was set up, for a done step. */
  summary: string | null;
  /** The Terms step's term to open and make current, while none is. */
  unmarked?: Named;
  /** Something to know about a done step, such as when it takes effect. */
  note?: string;
};

export type SetupProgress = {
  steps: SetupStep[];
  /** `by` is the name of whoever finished, when HQ knows it. */
  finished: null | { at: Date; by: string | null };
  /**
   * The term the starting permissions are for, while it's still ahead: they
   * wait for its first day.
   */
  startsLater: null | { name: string; startsOn: string };
  /**
   * Once setup is finished: what the executive board and the Treasurer can't
   * do in this term and the next, for each term with something missing.
   */
  gaps: Gap[];
};

export type Named = { id: string; name: string };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

async function row(db: Database, name: string): Promise<string | undefined> {
  const [found] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, name));
  return found?.value;
}

/** Whether setup has been finished; the menu and home page need only this. */
export async function setupFinished(db: Database): Promise<boolean> {
  return (await row(db, FINISHED_ROW)) !== undefined;
}

/**
 * The starter Chair role, which an admin grants to each chair position: null
 * before it's saved, or once an admin deletes it. Found by the id setup saved,
 * so renaming it changes nothing.
 */
export async function chairRoleId(db: Database): Promise<string | null> {
  const id = await row(db, CHAIR_ROW);
  if (id === undefined) return null;
  const [found] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.id, id));
  return found?.id ?? null;
}

/**
 * The group marked as the executive board and the positions chosen as
 * Treasurer and President, each null when none is, or when the chosen one was
 * deleted. A position is only ever the one picked, never found by its title,
 * and comes with its group when another has its name.
 */
export async function leaders(
  db: Database,
  groups?: GroupRow[],
): Promise<{
  board: Named | null;
  treasurer: Named | null;
  president: Named | null;
}> {
  const all = groups ?? (await listGroups(db, null));
  const [treasurerId, presidentId] = await allIn(db, [
    async () => row(db, TREASURER_ROW),
    async () => row(db, PRESIDENT_ROW),
  ]);
  const board = all.find((g) => g.isExecutiveBoard);
  const positions = all.flatMap((g) => g.positions);
  const named = (id: string | undefined) => {
    const found = positions.find((p) => p.id === id);
    return found ? { id: found.id, name: found.called } : null;
  };
  return {
    board: board ? { id: board.id, name: board.name } : null,
    treasurer: named(treasurerId),
    president: named(presidentId),
  };
}

/**
 * The term finishing setup gives the starting permissions for: the one today
 * is in, or the next to start. Never one that's over, even when it's still
 * marked current, since setup is finished once and nobody would ever get them.
 */
export async function startingTerm(db: Database) {
  const { timeZone } = await getChapterSettings(db);
  return officersTerm(await listTerms(db), chapterToday(timeZone));
}

/**
 * The terms that the executive board, a position in it or the Treasurer has
 * a role for: who finishing setup gives the starting roles to.
 */
async function termsWithRoles(
  db: Database,
  board: GroupRow | undefined,
  treasurerId: string | undefined,
): Promise<Set<string>> {
  const positionIds = [
    ...(board?.positions.map((p) => p.id) ?? []),
    ...(treasurerId ? [treasurerId] : []),
  ];
  if (!board && !positionIds.length) return new Set();
  const led = [...(await loadLeaders(db))].flatMap(([groupId, by]) =>
    positionIds.includes(by) ? [groupId] : [],
  );
  const rows = await db
    .selectDistinct({ termId: grants.termId })
    .from(grants)
    .where(
      and(
        eq(grants.needsApproval, false),
        or(
          board && eq(grants.groupId, board.id),
          led.length ? inArray(grants.groupId, led) : undefined,
          positionIds.length
            ? inArray(grants.positionId, positionIds)
            : undefined,
        ),
      ),
    );
  return new Set(rows.map((r) => r.termId));
}

/** Changes that count as an admin having looked over the roles. */
const ROLE_CHANGES = [
  "roles.create",
  "roles.update",
  "roles.delete",
  "grants.create",
  "grants.remove",
];

export async function setupProgress(db: Database): Promise<SetupProgress> {
  const [
    settings,
    savedName,
    finishedAt,
    terms,
    types,
    groups,
    [invited],
    [roleCount],
    roleChanges,
  ] = await allIn(db, [
    async () => getChapterSettings(db),
    async () => (await row(db, "appName")) ?? row(db, "name"),
    async () => row(db, FINISHED_ROW),
    async () => listTerms(db),
    async () => listAccountTypes(db),
    async () => listGroups(db, null),
    async () => db.select({ n: count() }).from(invitations),
    async () => db.select({ n: count() }).from(roles),
    async () =>
      db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(inArray(auditLog.action, ROLE_CHANGES))
        .limit(1),
  ]);
  const { board, treasurer } = await leaders(db, groups);
  // The Testers group comes with HQ, so an empty one isn't the chapter's own.
  const own = groups.filter((g) => !g.isTesters || g.positions.length > 0);
  const positions = groups.reduce((n, g) => n + g.positions.length, 0);

  const today = chapterToday(settings.timeZone);
  const term = terms.find((t) => t.isCurrent);
  // The term to make current while none is: the one that includes today, then
  // the next to start, then the last one (the list is newest first).
  const toMark = term
    ? undefined
    : (terms.filter((t) => t.endsOn >= today).at(-1) ?? terms[0]);
  const note =
    term &&
    noPermissionsToday(
      term,
      terms.filter((t) => t !== term),
      today,
    );
  // Before finishing, the term it would be for. After, the grants say which
  // term has the roles: terms and their dates can have changed since.
  let starting = officersTerm(terms, today);
  let gaps: Gap[] = [];
  if (finishedAt !== undefined) {
    const withRoles = await termsWithRoles(
      db,
      groups.find((g) => g.isExecutiveBoard),
      treasurer?.id,
    );
    gaps = await setupGaps(db, {
      terms,
      today,
      groups,
      treasurerId: treasurer?.id,
      starting: startingPermissions(),
    });
    const finishedOn = formatChapterTime(
      new Date(finishedAt),
      settings.timeZone,
      "yyyy-MM-dd",
    );
    // From the day it was finished on, the first term with roles is the one
    // that got them, so a later break doesn't say they're still to start.
    starting = officersTerm(
      terms.filter((t) => withRoles.has(t.id)),
      finishedOn,
    );
  }
  const startsLater =
    starting && starting.startsOn > today
      ? { name: starting.name, startsOn: starting.startsOn }
      : null;

  const step = (
    key: StepKey,
    summary: string | null,
    { optional = false, locked = false } = {},
  ): SetupStep => ({
    key,
    done: summary !== null,
    optional,
    locked,
    summary,
  });

  const steps = [
    step(
      "chapter",
      savedName === undefined
        ? null
        : `${appName(settings)} · ${timeZoneSummary(settings.timeZone)}`,
    ),
    // The mark, not the dates: requirements are empty until a term has it.
    {
      ...step("terms", term ? `${term.name} · current` : null),
      ...(toMark && { unmarked: { id: toMark.id, name: toMark.name } }),
      ...(note && { note }),
    },
    step(
      "account-types",
      types.length ? types.map((t) => t.name).join(", ") : null,
    ),
    step(
      "groups",
      positions
        ? `${plural(own.length, "group")} · ${plural(positions, "position")}`
        : null,
    ),
    step(
      "leaders",
      positions && board && treasurer
        ? `${board.name} · ${treasurer.name}`
        : null,
      { locked: !positions },
    ),
    step("roles", roleChanges.length ? plural(roleCount.n, "role") : null, {
      optional: true,
    }),
    step("invitations", invited.n ? `${invited.n} invited` : null, {
      optional: true,
    }),
  ];

  if (finishedAt === undefined) {
    return { steps, finished: null, startsLater, gaps };
  }
  const [entry] = await db
    .select({ memberId: auditLog.actorMemberId })
    .from(auditLog)
    .where(eq(auditLog.action, "setup.finish"))
    .orderBy(desc(auditLog.at))
    .limit(1);
  const by = entry?.memberId
    ? (await loadMemberNames(db, [entry.memberId])).get(entry.memberId)?.name
    : undefined;
  return {
    steps,
    finished: { at: new Date(finishedAt), by: by ?? null },
    startsLater,
    gaps,
  };
}

/**
 * The roles finishing makes, and who each is given to. Admins have every
 * permission already, and the starter Event organiser role already holds
 * "Edit all calendars", so neither gets anything here. Finishing also saves the
 * starter Chair role, which it grants to nobody.
 */
export const STARTING_ROLES: readonly {
  name: string;
  to: "board" | "treasurer";
  permissions: readonly Permission[];
}[] = [
  {
    name: "Executive board",
    to: "board",
    permissions: defaultPermissions("executive-board").filter(
      (p) => p !== "post-announcements",
    ),
  },
  // Its own role, so an admin can grant the same one to each chair position.
  { name: "Announcements", to: "board", permissions: ["post-announcements"] },
  {
    name: "Treasurer",
    to: "treasurer",
    permissions: defaultPermissions("treasurer"),
  },
];

/** The order the confirmation names the executive board's permissions in; the rest follow HQ's list. */
const NAMED_FIRST: Permission[] = [
  "delete-an-account",
  "set-requirements",
  "create-tasks",
  "edit-all-calendars",
  "manage-shared-files",
  "manage-chapter-chats",
  "download-csvs",
];

/** "Delete an account, set requirements, …" in HQ's own labels. */
function inWords(permissions: readonly Permission[]): string {
  const labels = new Map(PERMISSIONS.map((p) => [p.name, p.label]));
  const rank = (p: Permission) => {
    const i = NAMED_FIRST.indexOf(p);
    return i === -1 ? NAMED_FIRST.length : i;
  };
  return [...permissions]
    .sort((a, b) => rank(a) - rank(b))
    .map((p, i) => {
      const label: string = labels.get(p)!;
      return i === 0 ? label : label[0].toLowerCase() + label.slice(1);
    })
    .join(", ");
}

/** What finishing gives the executive board and the Treasurer. */
function startingPermissions() {
  const to = (who: "board" | "treasurer") =>
    STARTING_ROLES.filter((r) => r.to === who).flatMap((r) => r.permissions);
  return { board: to("board"), treasurer: to("treasurer") };
}

/** A term whose officers can't work yet, or this one with positions to fill. */
export type TermToReady = {
  id: string;
  name: string;
  startsOn: string;
  started: boolean;
  gap: Gap;
  /** Positions nobody holds, by name: only in the term today is in. */
  empty: string[];
  /** It's nearly here, and nobody has reviewed what carries over to it. */
  unreviewed: boolean;
  /** Nobody has chosen the day its requirements start. */
  noStartDay: boolean;
  /** Why nothing carries over to it, while its officers can't work. */
  nothingToCopy: NothingToCopy | null;
};

/**
 * What the home page asks officers to put right, once setup is finished (the
 * caller checks): for the term today is in and each one that can't wait,
 * soonest first.
 */
export async function termsToReady(db: Database): Promise<TermToReady[]> {
  const [{ timeZone }, terms] = await allIn(db, [
    async () => getChapterSettings(db),
    async () => listTerms(db),
  ]);
  const today = chapterToday(timeZone);
  const running = terms.find((t) => includesDay(t, today));
  const groups = await listGroups(db, running?.id ?? null);
  const { treasurer } = await leaders(db, groups);
  const gaps = await setupGaps(db, {
    terms,
    today,
    groups,
    treasurerId: treasurer?.id,
    starting: startingPermissions(),
    forHome: true,
  });
  const empty = running
    ? groups.flatMap((g) =>
        g.positions.filter((p) => !p.holderIds.length).map((p) => p.called),
      )
    : [];
  const { unreviewed, nothingToCopy } = await termsComingUp(db);
  const soon = new Set(
    unreviewed.flatMap((u) => (u.days <= REVIEW_WITHIN ? u.term.id : [])),
  );
  const undecided = new Set((await termsWithNoStartDay(db)).map((t) => t.id));
  return terms
    .toSorted((a, b) => a.startsOn.localeCompare(b.startsOn))
    .flatMap((term) => {
      const gap = gaps.find((g) => g.id === term.id && g.soon);
      const unfilled = term.id === running?.id ? empty : [];
      const noStartDay = undecided.has(term.id);
      if (!gap && !unfilled.length && !soon.has(term.id) && !noStartDay) {
        return [];
      }
      return {
        id: term.id,
        name: term.name,
        startsOn: term.startsOn,
        started: term.startsOn <= today,
        gap: gap ?? {
          id: term.id,
          name: term.name,
          soon: true,
          nobody: [],
          missing: [],
        },
        empty: unfilled,
        unreviewed: soon.has(term.id),
        noStartDay,
        // Only while its officers can't work: someone may have set it up.
        nothingToCopy: (gap && nothingToCopy.get(term.id)) ?? null,
      };
    });
}

export type StartingGrant = { name: string; kind: string; what: string };

/**
 * What the page and the confirmation say finishing gives, without the
 * permissions whose feature is off for everyone (`hidden`).
 */
export function startingGrants(
  chosen: { board: Named | null; treasurer: Named | null },
  hidden: ReadonlySet<Permission>,
): StartingGrant[] {
  return [
    {
      name: chosen.board?.name ?? "Executive board",
      kind: "Group",
      what: inWords(
        STARTING_ROLES.filter((r) => r.to === "board")
          .flatMap((r) => r.permissions)
          .filter((p) => !hidden.has(p)),
      ),
    },
    {
      name: "Event organiser",
      kind: "Starting role",
      what: inWords(defaultPermissions("event-organiser")),
    },
    {
      name: chosen.treasurer?.name ?? "Treasurer",
      kind: "Position",
      what: "Manage dues and fees (setting dues and fees, recording payments, changing one member's dues), manage the ledger, manage the store",
    },
    {
      name: "Admins",
      kind: "Everyone with the admin role",
      what: "Share calendars, change the menu",
    },
  ];
}
