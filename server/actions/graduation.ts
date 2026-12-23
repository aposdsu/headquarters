import { eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { accountTypes, members } from "../db/schema.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import { getGraduationOrder, loadOpenStatuses } from "../graduation.ts";
import { lockMembers } from "../members/lock.ts";
import {
  deletedAmong,
  memberName,
  memberNameColumns,
} from "../members/name.ts";
import { loadStatuses } from "../members/roster.ts";
import { graduationStep, type GraduationSkips } from "../members/table-view.ts";
import { termForToday } from "../terms.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";
import { recordStatuses } from "./officer-table.ts";

// The graduation order (Chapter settings › Account types) and "Graduate
// members" (Membership's Members tab).

const FEATURE = "graduation-order";

/** What to take out of the order: account types deleted since it was opened. */
async function goneFrom(tx: Database, ids: string[]): Promise<string> {
  const rows = await tx
    .select({ id: accountTypes.id, name: accountTypes.name })
    .from(accountTypes)
    .where(inArray(accountTypes.id, ids));
  const names = ids.flatMap((id) => rows.find((r) => r.id === id)?.name ?? []);
  if (!names.length) return "This account type isn't in HQ anymore.";
  const listed = new Intl.ListFormat("en-US").format(names);
  return names.length === 1
    ? `${listed} isn't in HQ anymore. Take it out of the order, then save again.`
    : `${listed} aren't in HQ anymore. Take them out of the order, then save again.`;
}

/** Replaces the whole order. */
export const setGraduationOrder = defineAction({
  name: "graduation.set-order",
  input: z.object({
    accountTypeIds: z
      .array(z.uuid())
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length, {
        error: "An account type is listed twice. Reload the page.",
      }),
  }),
  permission: "change-chapter-settings",
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const types = await tx
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt))
      .for("update");
    const live = new Set(types.map((t) => t.id));
    const gone = input.accountTypeIds.filter((id) => !live.has(id));
    if (gone.length) throw new InvalidInput("", await goneFrom(tx, gone));
    for (const { id } of types) {
      const at = input.accountTypeIds.indexOf(id);
      await tx
        .update(accountTypes)
        .set({ graduationPlace: at < 0 ? null : at + 1 })
        .where(eq(accountTypes.id, id));
    }
  },
  audit: () => ({
    summary: "Changed the graduation order",
    recordType: "graduation-order",
    recordId: "graduation-order",
    recordName: "Graduation order",
  }),
});

/**
 * Moves each member one step along the graduation order, for this term or a
 * later one. Earlier terms never change. The officer sends the step they were
 * shown for each member, and only someone still about to take that step moves:
 * two officers graduating the same people, or one request sent twice, can't
 * move anyone two steps.
 */
export const graduateMembers = defineAction({
  name: "members.graduate",
  input: z.object({
    termId: z.uuid(),
    members: z
      .array(z.object({ id: z.uuid(), from: z.uuid(), to: z.uuid() }))
      .min(1)
      .max(2000),
  }),
  permission: "change-a-members-status",
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const shown = new Map(input.members.map((m) => [m.id, m]));
    const ids = [...shown.keys()];
    // Before their statuses are read, so a change made meanwhile is seen.
    await lockMembers(tx, ids);

    const current = await termForToday(tx);
    const { terms, statuses } = current
      ? await loadOpenStatuses(tx, current.id, ids)
      : { terms: [], statuses: {} };
    // Placeholder copy, not yet worded by the designer.
    if (!terms.some((t) => t.id === input.termId)) {
      throw new InvalidInput("termId", "Choose this term or a later one.");
    }
    const found = await tx
      .select({ ...memberNameColumns, id: members.id })
      .from(members)
      .where(inArray(members.id, ids));
    if (found.length !== ids.length) throw new NotFound("That member");

    const { accountTypeIds: order } = await getGraduationOrder(tx);
    const typeNames = new Map(
      (await loadStatuses(tx)).map((t) => [t.id, t.name]),
    );
    const deleted = await deletedAmong(tx, ids);
    const skipped: GraduationSkips = { statusChanged: 0, orderChanged: 0 };
    const moves = found.flatMap((m) => {
      if (deleted.has(m.id)) {
        skipped.statusChanged++;
        return [];
      }
      const step = graduationStep(
        { order, terms, statuses },
        m.id,
        input.termId,
      );
      const { from, to } = shown.get(m.id)!;
      if (step.from !== from) {
        skipped.statusChanged++;
        return [];
      }
      if (step.to !== to) {
        skipped.orderChanged++;
        return [];
      }
      return {
        id: m.id,
        name: memberName(m),
        to,
        summary: `Graduated a member from ${typeNames.get(from)} to ${typeNames.get(to)}`,
      };
    });
    if (moves.length) {
      const changed = await recordStatuses(
        tx,
        input.termId,
        moves.map((m) => ({ memberId: m.id, accountTypeId: m.to })),
      );
      await followAccountTypes(tx, changed);
    }
    return { graduated: moves.map((m) => m.id), skipped, moves };
  },
  audit: (_input, { moves }) =>
    moves.map((m) => ({
      summary: m.summary,
      recordType: "member",
      recordId: m.id,
      recordName: m.name,
    })),
});
