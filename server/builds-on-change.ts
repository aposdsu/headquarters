import { and, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { typeChain } from "../lib/audience.ts";
import { resolveTargets } from "../lib/targets.ts";
import { type Audience, chosen } from "./audience.ts";
import { loadCalendarAudiences } from "./calendars.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  announcements,
  events,
  grants,
  memberAccountTypes,
  requirementTargets,
  taskAudiences,
  tasks,
  terms,
} from "./db/schema.ts";
import {
  type Account,
  duesOverpaid,
  loadAccounts,
  loadUsualDues,
  type Rebased,
} from "./dues.ts";
import { isOn } from "./features/check.ts";
import { loadMemberNames } from "./members/name.ts";
import type { Access } from "./permissions/check.ts";
import { listProfileFields } from "./profile-fields.ts";
import { inChapter, type Kind, listRequirements } from "./requirements.ts";
import { closesOn, taskToday } from "./tasks.ts";
import { termForToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

// What would change for an account type's members if it built on another type,
// for the form to say before it's saved: this term, and for dues every term,
// since what a type builds on has no term. An amount set on the type itself
// never changes. What belongs to a feature that's off for the
// reader is left out.

export type BuildsOnChange = {
  /** Members with this type this term. With none, nothing else is worked out. */
  members: number;
  /** Required amounts that change, in the requirement's unit; null when the type doesn't owe it. */
  amounts: {
    requirement: string;
    kind: Kind;
    from: number | null;
    to: number | null;
  }[];
  /** This term's dues in cents, null for a type that pays none; null when they stay the same. */
  dues: { from: number | null; to: number | null } | null;
  /** The same for each other term it changes for someone who had the type then. */
  otherDues: { term: string; from: number | null; to: number | null }[];
  roles: { added: number; removed: number };
  /** How many things start or stop being for the type's members. */
  meantFor: {
    announcements: number;
    tasks: number;
    events: number;
    calendars: number;
    profileFields: number;
  };
  /** By term, members this would leave having paid more toward its dues than they owe. */
  overpaid: {
    term: string;
    members: { name: string; paidCents: number; overCents: number }[];
  }[];
};

type Feature = Parameters<typeof isOn>[1];

export async function buildsOnChange(
  db: Database,
  access: Access,
  change: Rebased,
): Promise<BuildsOnChange> {
  const term = await termForToday(db);
  const members = term ? await holding(db, change.id, term.id) : 0;
  if (!members || !term) {
    return {
      members,
      amounts: [],
      dues: null,
      otherDues: [],
      roles: { added: 0, removed: 0 },
      meantFor: {
        announcements: 0,
        tasks: 0,
        events: 0,
        calendars: 0,
        profileFields: 0,
      },
      overpaid: [],
    };
  }

  const types = await db
    .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
    .from(accountTypes);
  const rebased = types.map((t) => (t.id === change.id ? change : t));
  const before = chainOf(types, change.id);
  const after = chainOf(rebased, change.id);
  const on = (feature: Feature) => isOn(db, feature, access);

  const [amounts, dues, roles, meantFor] = await allIn(db, [
    async () =>
      on("requirements").then((yes) =>
        yes ? changedAmounts(db, term.id, change.id, types, rebased) : [],
      ),
    async () =>
      on("dues").then((yes) =>
        yes
          ? changedDues(db, term.id, change)
          : { dues: null, otherDues: [], overpaid: [] },
      ),
    async () => changedRoles(db, term.id, before, after),
    async () => changedMeantFor(db, term.id, before, after, on),
  ]);
  return { members, amounts, ...dues, roles, meantFor };
}

/** How many members still in the chapter have the type in a term. */
function holding(db: Database, typeId: string, termId: string) {
  return db.$count(
    memberAccountTypes,
    and(
      eq(memberAccountTypes.accountTypeId, typeId),
      eq(memberAccountTypes.termId, termId),
      inChapter(db, memberAccountTypes.memberId),
    ),
  );
}

function chainOf(types: Rebased[], id: string): string[] {
  const buildsOn = new Map(
    types.flatMap((t) => (t.buildsOnId ? [[t.id, t.buildsOnId] as const] : [])),
  );
  return typeChain(buildsOn, id);
}

async function changedAmounts(
  db: Database,
  termId: string,
  typeId: string,
  types: Rebased[],
  rebased: Rebased[],
): Promise<BuildsOnChange["amounts"]> {
  const [requirements, targets] = await allIn(db, [
    async () => listRequirements(db, termId),
    async () =>
      db
        .select()
        .from(requirementTargets)
        .where(eq(requirementTargets.termId, termId)),
  ]);
  return requirements.flatMap((r) => {
    const own = new Map(
      targets
        .filter((t) => t.requirementId === r.id)
        .map((t) => [t.accountTypeId, t.amount]),
    );
    const owed = (all: Rebased[]) =>
      resolveTargets(all, own).find((t) => t.accountTypeId === typeId)
        ?.amount ?? null;
    const from = owed(types);
    const to = owed(rebased);
    return from === to ? [] : [{ requirement: r.name, kind: r.kind, from, to }];
  });
}

async function changedDues(
  db: Database,
  termId: string,
  change: Rebased,
): Promise<Pick<BuildsOnChange, "dues" | "otherDues" | "overpaid">> {
  const [usual, usualAfter, held] = await allIn(db, [
    async () => loadUsualDues(db),
    async () => loadUsualDues(db, change),
    async () =>
      db
        .select({
          memberId: memberAccountTypes.memberId,
          termId: terms.id,
          term: terms.name,
        })
        .from(memberAccountTypes)
        .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
        .where(
          and(
            eq(memberAccountTypes.accountTypeId, change.id),
            inChapter(db, memberAccountTypes.memberId),
          ),
        )
        .orderBy(terms.startsOn),
  ]);
  const changed = [...new Set(held.map((h) => h.termId))].flatMap((id) => {
    const from = usual.get(id)?.get(change.id)?.amount ?? null;
    const to = usualAfter.get(id)?.get(change.id)?.amount ?? null;
    if (from === to) return [];
    const holders = held.filter((h) => h.termId === id);
    return [{ id, name: holders[0]!.term, from, to, holders }];
  });
  if (!changed.length) return { dues: null, otherDues: [], overpaid: [] };

  const ids = [
    ...new Set(changed.flatMap((t) => t.holders.map((h) => h.memberId))),
  ];
  const [accounts, accountsAfter, names] = await allIn(db, [
    async () => loadAccounts(db, ids),
    async () => loadAccounts(db, ids, { rebased: change }),
    async () => loadMemberNames(db, ids),
  ]);
  const overpaid = changed.flatMap((t) => {
    const over = (account: Account) =>
      duesOverpaid(account).find((o) => o.termId === t.id)?.cents ?? 0;
    const members = t.holders
      .flatMap(({ memberId }) => {
        const account = accountsAfter.get(memberId)!;
        const overCents = over(account);
        if (overCents <= over(accounts.get(memberId)!)) return [];
        const paidCents = account.payments
          .filter((p) => p.charge?.kind === "dues" && p.charge.id === t.id)
          .reduce((sum, p) => sum + p.amountCents, 0);
        return [{ name: names.get(memberId)!.name, paidCents, overCents }];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return members.length ? [{ term: t.name, members }] : [];
  });
  const now = changed.find((t) => t.id === termId);
  return {
    dues: now ? { from: now.from, to: now.to } : null,
    otherDues: changed
      .filter((t) => t !== now)
      .map(({ name, from, to }) => ({ term: name, from, to })),
    overpaid,
  };
}

/** Roles in force this term that reach the type through one chain and not the other. */
async function changedRoles(
  db: Database,
  termId: string,
  before: string[],
  after: string[],
): Promise<BuildsOnChange["roles"]> {
  const given = await db
    .select({ roleId: grants.roleId, typeId: grants.accountTypeId })
    .from(grants)
    .where(
      and(
        eq(grants.termId, termId),
        eq(grants.needsApproval, false),
        inArray(grants.accountTypeId, [...before, ...after]),
      ),
    );
  const through = (chain: string[]) =>
    new Set(
      given.filter((g) => chain.includes(g.typeId!)).map((g) => g.roleId),
    );
  const had = through(before);
  const has = through(after);
  return {
    added: [...has].filter((id) => !had.has(id)).length,
    removed: [...had].filter((id) => !has.has(id)).length,
  };
}

async function changedMeantFor(
  db: Database,
  termId: string,
  before: string[],
  after: string[],
  on: (feature: Feature) => Promise<boolean>,
): Promise<BuildsOnChange["meantFor"]> {
  const changes = (audience: Audience | null) => {
    const a = chosen(audience ?? "everyone");
    if (a === "everyone") return false;
    const reaches = (chain: string[]) =>
      a.accountTypeIds.some((id) => chain.includes(id));
    return reaches(before) !== reaches(after);
  };
  const count = async (
    feature: Feature,
    read: () => Promise<{ audience: Audience | null }[]>,
  ) =>
    (await on(feature))
      ? (await read()).filter((r) => changes(r.audience)).length
      : 0;

  const [posts, todo, coming, calendars, fields] = await allIn(db, [
    async () =>
      count("announcements", () =>
        db.select({ audience: announcements.audience }).from(announcements),
      ),
    async () => count("tasks", () => openTasks(db, termId)),
    async () =>
      count("events", () =>
        db
          .select({ audience: events.whoCanSee })
          .from(events)
          .where(and(isNull(events.cancelledAt), gte(events.endsAt, now()))),
      ),
    async () =>
      count("month-calendar", async () =>
        [...(await loadCalendarAudiences(db)).values()].map((audience) => ({
          audience,
        })),
      ),
    async () =>
      count("roster", async () =>
        (await listProfileFields(db)).filter((f) => f.visibility === "some"),
      ),
  ]);
  return {
    announcements: posts,
    tasks: todo,
    events: coming,
    calendars,
    profileFields: fields,
  };
}

/** Who each of the term's open tasks is for. The dues task follows the dues, so it's left out. */
async function openTasks(
  db: Database,
  termId: string,
): Promise<{ audience: Audience }[]> {
  const today = await taskToday(db);
  const rows = await db
    .select({
      taskId: tasks.id,
      dueOn: tasks.dueOn,
      endsOn: terms.endsOn,
      accountTypeId: taskAudiences.accountTypeId,
      groupId: taskAudiences.groupId,
      positionId: taskAudiences.positionId,
      memberId: taskAudiences.memberId,
    })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .innerJoin(taskAudiences, eq(taskAudiences.taskId, tasks.id))
    .where(and(eq(tasks.termId, termId), ne(tasks.how, "dues")));
  const open = rows.filter((r) => today <= closesOn(r.dueOn, r.endsOn));
  return [...new Set(open.map((r) => r.taskId))].map((id) => ({
    audience: open.filter((r) => r.taskId === id),
  }));
}
