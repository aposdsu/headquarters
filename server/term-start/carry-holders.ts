import { alias } from "drizzle-orm/pg-core";
import {
  accountTypes,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positionTransitions,
  positions,
  roles,
} from "../db/schema.ts";
import type { Database } from "../db/index.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { formerStatus } from "../former-status.ts";
import { loadPositionNames } from "../position-names.ts";
import { type Term } from "./term-timing.ts";
import {
  type Choices,
  type Named,
  inChapter,
  keepDecided,
  startsTicked,
} from "./carry-choices.ts";

/** Members' statuses last term, beside the ones in the new term. */
const statusBefore = alias(memberAccountTypes, "status_before");

/**
 * Who carries on. Last term's holders do, in the positions nobody has been
 * named for. One whose hand-over is finished stays empty: its holders have
 * handed it over.
 */
export async function decideHolders(
  db: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const held = await db
    .select({
      positionId: positions.id,
      memberId: positionHolders.memberId,
      member: memberNameColumns,
      // The one set for the new term, or the one they'd bring into it.
      status: sql<
        string | null
      >`coalesce(${memberAccountTypes.accountTypeId}, ${statusBefore.accountTypeId})`,
    })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    .leftJoin(
      statusBefore,
      and(
        eq(statusBefore.memberId, positionHolders.memberId),
        eq(statusBefore.termId, from.id),
      ),
    )
    .leftJoin(
      memberAccountTypes,
      and(
        eq(memberAccountTypes.memberId, positionHolders.memberId),
        eq(memberAccountTypes.termId, term.id),
      ),
    )
    .where(
      and(
        eq(positionHolders.termId, from.id),
        eq(positionHolders.recordOnly, false),
        isNull(positions.deletedAt),
        inChapter,
      ),
    )
    .orderBy(asc(positions.name), asc(members.lastName), asc(members.id));
  const named = await db
    .selectDistinct({ id: positionHolders.positionId })
    .from(positionHolders)
    .where(eq(positionHolders.termId, term.id));
  const handedOver = await db
    .select({ id: positionTransitions.positionId })
    .from(positionTransitions)
    .where(
      and(
        eq(positionTransitions.toTermId, term.id),
        isNotNull(positionTransitions.completedAt),
      ),
    );
  const settled = new Set([...named, ...handedOver].map((p) => p.id));
  const former = await formerStatus(db);
  return held
    .filter((h) => !settled.has(h.positionId))
    .map((h) => {
      const starts = startsTicked.holder(h.status, former);
      return {
        ...h,
        starts,
        carry:
          choices({ positionId: h.positionId, memberId: h.memberId }, starts) ??
          starts,
      };
    });
}

export async function carryHolders(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const decided = await decideHolders(tx, term, from, choices);
  await keepDecided(
    tx,
    term.id,
    "holders",
    decided.map(({ positionId, memberId, carry }) => ({
      positionId,
      memberId,
      carry,
    })),
  );
  const carried = decided.filter((d) => d.carry);
  if (carried.length) {
    await tx.insert(positionHolders).values(
      carried.map(({ positionId, memberId }) => ({
        positionId,
        memberId,
        termId: term.id,
        // However late HQ gets to it, they carried on from the first day.
        heldFrom: term.startsOn,
      })),
    );
  }
  const called = await loadPositionNames(tx);
  return carried.map((c) => ({
    action: "positions.carry-over",
    summary: `Carried ${memberName(c.member)} over as ${called.get(c.positionId)} for ${term.name}`,
    recordType: "position",
    recordId: c.positionId,
    recordName: called.get(c.positionId)!,
  }));
}

const holderOf = (g: typeof grants.$inferSelect) =>
  [g.roleId, g.groupId, g.positionId, g.accountTypeId, g.memberId].join(" ");

/**
 * The roles given last term, to whoever still exists. One the same holder
 * already has for the new term is `already` there, so there's nothing to
 * decide.
 */
export async function decideGrants(
  db: Database,
  term: Named,
  from: Named,
  choices: Choices,
) {
  const there = new Set(
    (await db.select().from(grants).where(eq(grants.termId, term.id))).map(
      holderOf,
    ),
  );
  const given = await db
    .select({
      grant: grants,
      role: roles.name,
      group: groups.name,
      positionId: positions.id,
      accountType: accountTypes.name,
      member: memberNameColumns,
    })
    .from(grants)
    .innerJoin(roles, eq(roles.id, grants.roleId))
    .leftJoin(
      groups,
      and(eq(groups.id, grants.groupId), isNull(groups.deletedAt)),
    )
    .leftJoin(
      positions,
      and(eq(positions.id, grants.positionId), isNull(positions.deletedAt)),
    )
    .leftJoin(
      accountTypes,
      and(
        eq(accountTypes.id, grants.accountTypeId),
        isNull(accountTypes.deletedAt),
      ),
    )
    .leftJoin(members, and(eq(members.id, grants.memberId), inChapter))
    .where(eq(grants.termId, from.id))
    .orderBy(asc(roles.name), asc(grants.id));
  const called = await loadPositionNames(db);
  return given.flatMap(
    ({ grant, role, group, positionId, accountType, member }) => {
      const to =
        group ??
        called.get(positionId ?? "") ??
        accountType ??
        (member && memberName(member));
      if (!to) return [];
      const starts = startsTicked.grant(grant);
      const carry = choices({ grantId: grant.id }) ?? starts;
      return {
        grant,
        role,
        to,
        starts,
        carry,
        already: there.has(holderOf(grant)),
      };
    },
  );
}

export async function carryGrants(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const decided = (await decideGrants(tx, term, from, choices)).filter(
    (d) => !d.already,
  );
  await keepDecided(
    tx,
    term.id,
    "grants",
    decided.map(({ grant, carry }) => ({ grantId: grant.id, carry })),
  );
  const audit = [];
  for (const { grant, role, to } of decided.filter((d) => d.carry)) {
    const [carried] = await tx
      .insert(grants)
      .values({
        roleId: grant.roleId,
        termId: term.id,
        groupId: grant.groupId,
        positionId: grant.positionId,
        accountTypeId: grant.accountTypeId,
        memberId: grant.memberId,
        needsApproval: grant.needsApproval,
        approverMemberId: grant.approverMemberId,
      })
      .onConflictDoNothing()
      .returning({ id: grants.id });
    // Given for the new term already, so there was nothing to carry.
    if (!carried) continue;
    audit.push({
      action: "grants.carry-over",
      summary: `Carried ${role} for ${to} over to ${term.name}`,
      recordType: "grant",
      recordId: carried.id,
      recordName: role,
    });
  }
  return audit;
}
