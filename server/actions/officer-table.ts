import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  familyLinks,
  memberAccountTypeChanges,
  memberAccountTypes,
  members,
  officerTableViews,
  positionHolders,
  positions,
} from "../db/schema.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import type { HeldUntil } from "../invitations.ts";
import { deliverQueued, transactionThenDeliver } from "../jobs/outbox.ts";
import type { AddressToCheck } from "../members/address-check.ts";
import { lockMembers } from "../members/lock.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import { can } from "../permissions/check.ts";
import { giveHoldings, keepEnded } from "../position-holdings.ts";
import { loadPositionNames } from "../position-names.ts";
import { carryStatusChanges } from "../term-start.ts";
import { getTerm, termForToday } from "../terms.ts";
import { syncTransitions } from "../transitions.ts";
import { changedSince } from "./changed-since.ts";
import {
  defineAction,
  InvalidInput,
  accessNow,
  Forbidden,
  lockLastAdminCheck,
  NotFound,
  type ActionOptions,
  type ActionResult,
  type Actor,
} from "./define.ts";
import { lockTree, setBigs, setLittles } from "./family-tree.ts";
import { changeMemberEmail, saveProfileAnswers } from "./members.ts";

// What the officer table saves. A row is saved by the same actions as
// anywhere else in the app (profile answers, the email change) plus status and
// positions below, each with its own permission and audit entry.

/** A member whose record can change: a deleted account's can't. */
async function named(tx: Database, memberId: string) {
  const [member] = await tx
    .select(memberNameColumns)
    .from(members)
    .where(and(eq(members.id, memberId), isNull(members.deletedAt)))
    .for("update");
  if (!member) throw new NotFound("That member");
  return {
    id: memberId,
    name: memberName(member),
    firstName: shownFirstName(member),
  };
}

async function currentTerm(tx: Database) {
  const term = await termForToday(tx);
  if (!term) throw new InvalidInput("", "There's no current term to change.");
  return term;
}

/**
 * Records members' statuses for a term, and the day each one changed. Answers
 * who changed: the caller then brings their dues in step with
 * `followAccountTypes`, once for everyone it changed.
 */
export async function recordStatuses(
  tx: Database,
  termId: string,
  statuses: { memberId: string; accountTypeId: string }[],
): Promise<string[]> {
  const memberIds = statuses.map((s) => s.memberId);
  await lockMembers(tx, memberIds);
  const rows = await tx
    .select()
    .from(memberAccountTypes)
    .where(
      and(
        inArray(memberAccountTypes.memberId, memberIds),
        eq(memberAccountTypes.termId, termId),
      ),
    );
  const before = new Map(rows.map((r) => [r.memberId, r.accountTypeId]));
  const changed = statuses
    .filter((s) => before.get(s.memberId) !== s.accountTypeId)
    .map((s) => s.memberId);
  if (!changed.length) return [];
  await tx
    .insert(memberAccountTypes)
    .values(statuses.map((s) => ({ ...s, termId })))
    .onConflictDoUpdate({
      target: [memberAccountTypes.memberId, memberAccountTypes.termId],
      set: { accountTypeId: sql`excluded.account_type_id` },
    });
  await carryStatusChanges(
    tx,
    termId,
    statuses
      .filter((s) => changed.includes(s.memberId))
      .map((s) => ({
        memberId: s.memberId,
        from: before.get(s.memberId),
        to: s.accountTypeId,
      })),
  );
  // The timeline shows the day a type changed part way through a term.
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const partWay = changed.filter((id) => before.has(id));
  if (partWay.length && today > (await getTerm(tx, termId))!.startsOn) {
    await tx
      .insert(memberAccountTypeChanges)
      .values(
        partWay.map((memberId) => ({ memberId, termId, changedOn: today })),
      )
      .onConflictDoUpdate({
        target: [
          memberAccountTypeChanges.memberId,
          memberAccountTypeChanges.termId,
        ],
        set: { changedOn: today },
      });
  }
  return changed;
}

/** `recordStatuses` for one member and the current term: whether it changed. */
export async function recordStatus(
  tx: Database,
  memberId: string,
  accountTypeId: string,
): Promise<boolean> {
  const term = await currentTerm(tx);
  const changed = await recordStatuses(tx, term.id, [
    { memberId, accountTypeId },
  ]);
  return changed.length > 0;
}

/** Sets a member's status (their account type) for the current term. */
export const setMemberStatus = defineAction({
  name: "members.set-status",
  input: z.object({ memberId: z.uuid(), accountTypeId: z.uuid() }),
  permission: "change-a-members-status",
  feature: "roster",
  lastAdminCheck: true,
  permissionGiversCheck: "row",
  run: async ({ tx, input }) => {
    const member = await named(tx, input.memberId);
    const [type] = await tx
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(
        and(
          eq(accountTypes.id, input.accountTypeId),
          isNull(accountTypes.deletedAt),
        ),
      );
    if (!type) throw new NotFound("That account type");
    if (await recordStatus(tx, member.id, type.id)) {
      await followAccountTypes(tx, [member.id]);
    }
    return member;
  },
  audit: (_input, member) => ({
    summary: "Changed a member's status",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/**
 * Makes the positions a member holds this term exactly these. `loaded` is what
 * the page showed them holding: when someone else has changed that since,
 * it's refused, saying what they hold now.
 */
export const setMemberPositions = defineAction({
  name: "members.set-positions",
  input: z.object({
    memberId: z.uuid(),
    positionIds: z.array(z.uuid()).max(100),
    loaded: z.array(z.uuid()).optional(),
    // Which of the ones they come off they should never have held.
    addedByMistake: z.array(z.uuid()).max(100).optional(),
  }),
  permission: "manage-groups-and-positions",
  feature: "groups-and-positions",
  lastAdminCheck: true,
  permissionGiversCheck: "row",
  run: async ({ tx, actor, input }) => {
    const member = await named(tx, input.memberId);
    const term = await currentTerm(tx);
    const ids = [...new Set(input.positionIds)];
    const live = await tx
      .select({ id: positions.id })
      .from(positions)
      .where(isNull(positions.deletedAt));
    const liveIds = live.map((p) => p.id);
    const missing = ids.filter((id) => !liveIds.includes(id));
    if (missing.length) {
      const [disabled] = await tx
        .select({ name: positions.name })
        .from(positions)
        .where(
          and(inArray(positions.id, missing), isNotNull(positions.disabledAt)),
        );
      if (!disabled) throw new NotFound("That position");
      throw new InvalidInput("positionIds", `${disabled.name} was disabled.`);
    }
    if (input.loaded) {
      const held = await tx
        .select({ id: positionHolders.positionId })
        .from(positionHolders)
        .where(
          and(
            eq(positionHolders.memberId, member.id),
            eq(positionHolders.termId, term.id),
          ),
        );
      const inChapter = (from: string[]) => ({
        positions: from.filter((id) => liveIds.includes(id)).sort(),
      });
      const now = inChapter(held.map((h) => h.id));
      if (
        changedSince(inChapter(ids), inChapter(input.loaded), now).length > 0
      ) {
        const called = await loadPositionNames(tx);
        const line = holdsNow(now.positions.map((id) => called.get(id)!));
        throw new InvalidInput("positionIds", line, {
          positionIds: [line],
          [HOLDS]: now.positions,
        });
      }
    }
    // Deleted positions keep their holders; only live ones are replaced. One
    // they keep stays as it is, with the day they were given it.
    const leaving = liveIds.filter((id) => !ids.includes(id));
    const gone = leaving.length
      ? await tx
          .delete(positionHolders)
          .where(
            and(
              eq(positionHolders.memberId, member.id),
              eq(positionHolders.termId, term.id),
              inArray(positionHolders.positionId, leaving),
            ),
          )
          .returning()
      : [];
    await keepEnded(
      tx,
      gone,
      (h) => input.addedByMistake?.includes(h.positionId) ?? false,
    );
    await giveHoldings(
      tx,
      ids.map((positionId) => ({
        positionId,
        memberId: member.id,
        termId: term.id,
      })),
    );
    await syncTransitions(
      tx,
      [...gone.map((g) => g.positionId), ...ids].map((positionId) => ({
        positionId,
        termId: term.id,
      })),
      actor.memberId,
    );
    return member;
  },
  audit: (_input, member) => ({
    summary: "Changed a member's positions",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

const linkChange = z.object({
  add: z
    .array(z.object({ memberId: z.uuid(), official: z.boolean() }))
    .max(100),
  remove: z.array(z.uuid()).max(100),
});

const rowSchema = z.object({
  memberId: z.uuid(),
  status: z.uuid().optional(),
  positionIds: z.array(z.uuid()).optional(),
  // The positions they held when these were chosen, sent with `positionIds`.
  loadedPositionIds: z.array(z.uuid()).optional(),
  // The ones they come off that they were only given by mistake.
  positionsAddedByMistake: z.array(z.uuid()).optional(),
  // How long these may be is each cell's own action's to say, so one that's too
  // long fails its row and not the whole save.
  email: z.string().trim().optional(),
  answers: z.record(z.uuid(), z.string().nullable()).optional(),
  bigs: linkChange.optional(),
  littles: linkChange.optional(),
});
const rowsSchema = z.array(rowSchema).max(2000);

export type RowChange = z.input<typeof rowSchema>;
export type RowFailure = {
  memberId: string;
  field: string;
  message: string;
  /** Not saved until these addresses are checked: ask, then save it again. */
  check?: AddressToCheck[];
  /** The positions they hold now, when someone else changed them meanwhile. */
  holds?: string[];
};
export type SaveRowsResult = {
  saved: string[];
  failed: RowFailure[];
  /** Addresses a new invitation went to. */
  invited: string[];
  /** When those that wait go out, by address, when any do. */
  held?: Record<string, NonNullable<HeldUntil>>;
  /**
   * New addresses of members who sign in: a link went there, and the email
   * changes only once they open it.
   */
  linked: string[];
};

/** A member's bigs or littles with what the officer added and took off. */
async function relinked(
  tx: Database,
  side: "bigs" | "littles",
  memberId: string,
  { add, remove }: z.output<typeof linkChange>,
) {
  const [own, other] =
    side === "bigs"
      ? (["littleId", "bigId"] as const)
      : (["bigId", "littleId"] as const);
  const now = await tx
    .select()
    .from(familyLinks)
    .where(eq(familyLinks[own], memberId))
    .orderBy(familyLinks.seq);
  const links = new Map(now.map((l) => [l[other], l.official]));
  for (const id of remove) links.delete(id);
  for (const l of add) links.set(l.memberId, l.official);
  return [...links].map(([id, official]) => ({ memberId: id, official }));
}

// "Chair, Historian and Treasurer": British English leaves out the last comma,
// as the app does.
const ALL_OF_THEM = new Intl.ListFormat("en-GB");

/** Beside that refusal's message, the ids of the positions they hold now. */
const HOLDS = "holds";

/** A row's positions that someone else changed, with what they are now. */
const holdsNow = (positions: string[]) =>
  `Changed by another officer. Current: ${
    positions.length
      ? ALL_OF_THEM.format(positions.sort((a, b) => a.localeCompare(b)))
      : "Not assigned"
  }.`;

const FORBIDDEN = "No permission to edit.";
const GONE = "This record changed. Reload the page.";

class Refused extends Error {
  readonly failure: Omit<RowFailure, "memberId">;
  constructor(
    field: string,
    message: string,
    { check, holds }: Pick<RowFailure, "check" | "holds"> = {},
  ) {
    super(message);
    this.failure = {
      field,
      message,
      ...(check && { check }),
      ...(holds && { holds }),
    };
  }
}

/** Saves one row's cells with the actions that own them. */
async function saveRow(
  tx: Database,
  actor: Actor,
  row: z.output<typeof rowSchema>,
  /** Without "Manage the roster" only a status can be changed. */
  manages: boolean,
  options?: ActionOptions,
) {
  const { memberId } = row;
  if (!manages) {
    const other = (
      ["email", "positionIds", "answers", "bigs", "littles"] as const
    ).find((key) => row[key] !== undefined);
    if (other) {
      const field = other === "positionIds" ? "position" : other;
      throw new Refused(field, FORBIDDEN);
    }
  }
  function check<T>(field: string, result: ActionResult<T>): T {
    if (result.ok) return result.data;
    if (result.error === "invalid-input") {
      const [key, messages] = Object.entries(result.fieldErrors)[0]!;
      throw new Refused(field === "answers" ? key : field, messages[0]!, {
        check: result.check,
        holds: result.fieldErrors[HOLDS],
      });
    }
    throw new Refused(field, result.error === "forbidden" ? FORBIDDEN : GONE);
  }
  const sent: { invited?: string; held?: HeldUntil; linked?: string } = {};
  if (row.email !== undefined) {
    const data = check(
      "email",
      await changeMemberEmail(tx, actor, { memberId, email: row.email }),
    );
    if (data.invited) sent.invited = row.email;
    sent.held = data.heldUntil;
    if (data.waiting) sent.linked = row.email;
  }
  if (row.status !== undefined) {
    check(
      "status",
      await setMemberStatus(
        tx,
        actor,
        { memberId, accountTypeId: row.status },
        options,
      ),
    );
  }
  if (row.positionIds !== undefined) {
    check(
      "position",
      await setMemberPositions(
        tx,
        actor,
        {
          memberId,
          positionIds: row.positionIds,
          loaded: row.loadedPositionIds,
          addedByMistake: row.positionsAddedByMistake,
        },
        options,
      ),
    );
  }
  if (row.bigs) {
    const bigs = await relinked(tx, "bigs", memberId, row.bigs);
    check("bigs", await setBigs(tx, actor, { memberId, bigs }));
  }
  if (row.littles) {
    const littles = await relinked(tx, "littles", memberId, row.littles);
    check("littles", await setLittles(tx, actor, { memberId, littles }));
  }
  if (row.answers && Object.keys(row.answers).length) {
    check(
      "answers",
      await saveProfileAnswers(tx, actor, { memberId, answers: row.answers }),
    );
  }
  return sent;
}

/**
 * Saves many rows in one transaction. Each row is all or nothing: one that
 * can't be saved is undone and reported, and the others still save.
 */
export async function saveMemberRows(
  db: Database,
  actor: Actor | null,
  input: unknown,
  options?: ActionOptions,
): Promise<SaveRowsResult | null> {
  const rows = rowsSchema.safeParse(input);
  if (!actor || !rows.success) return null;
  const result: SaveRowsResult = {
    saved: [],
    failed: [],
    invited: [],
    linked: [],
  };
  const save = async (tx: Database) => {
    // A change of email, status or positions takes it, maybe after an earlier
    // row has locked its member.
    if (
      rows.data.some((r) => r.email !== undefined || r.status || r.positionIds)
    ) {
      await lockLastAdminCheck(tx);
    }
    // Before any member, as a change to the tree itself takes it, and before
    // the links are read, so another change can't come between.
    if (rows.data.some((r) => r.bigs || r.littles)) await lockTree(tx);
    // Every change from the table also needs "Manage the roster", whatever
    // else the row needs, except a status, which its own permission covers.
    const access = await accessNow(tx, actor);
    const manages = can(access, "manage-the-roster");
    if (!manages && !can(access, "change-a-members-status")) return false;
    // Together and in one order, so this can't deadlock with a change to dues.
    await lockMembers(
      tx,
      rows.data.map((r) => r.memberId),
    );
    for (const row of rows.data) {
      try {
        const sent = await transactionThenDeliver(tx, (one) =>
          saveRow(one, actor, row, manages, options),
        );
        result.saved.push(row.memberId);
        if (sent.invited) result.invited.push(sent.invited);
        if (sent.invited && sent.held) {
          result.held = { ...result.held, [sent.invited]: sent.held };
        }
        if (sent.linked) result.linked.push(sent.linked);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        result.failed.push({ memberId: row.memberId, ...error.failure });
      }
    }
    return true;
  };
  let committed: object | undefined;
  const allowed = await db
    .transaction((tx) => {
      committed = tx;
      return save(tx);
    })
    .catch((error: unknown) => {
      if (error instanceof Forbidden) return false;
      throw error;
    });
  if (!allowed) return null;
  // What the saved rows queued: only now is any of it certain.
  if (committed) await deliverQueued(db, committed);
  return result;
}

/** Remembers an officer's columns, their widths and rows per page. */
export const saveOfficerTableView = defineAction({
  name: "members.save-officer-table-view",
  input: z.object({
    columns: z.array(z.string().max(64)).max(200).nullable().optional(),
    widths: z
      .record(z.string().max(64), z.int().min(80).max(640))
      .nullable()
      .optional(),
    rowsPerPage: z.enum(["25", "50", "100", "All"]).optional(),
  }),
  permission: "any-member",
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const set = {
      ...(input.columns !== undefined && { columns: input.columns }),
      ...(input.widths !== undefined && { widths: input.widths }),
      ...(input.rowsPerPage && { rowsPerPage: input.rowsPerPage }),
    };
    if (!Object.keys(set).length) return;
    await tx
      .insert(officerTableViews)
      .values({ memberId: actor.memberId, ...set })
      .onConflictDoUpdate({ target: officerTableViews.memberId, set });
  },
  // How one officer's own screen is set up changes nothing about the chapter.
  audit: () => null,
});
