import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { accountTypes, memberAccountTypes, members } from "../db/schema.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import { getGraduationOrder } from "../graduation.ts";
import { lockMembers } from "../members/lock.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { termForToday, termsFrom } from "../terms.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// The graduation order (Chapter settings › Account types) and "Graduate
// members" (Membership's Members tab).

const FEATURE = "graduation-order";

/** Replaces the whole order and what graduating makes members. */
export const setGraduationOrder = defineAction({
  name: "graduation.set-order",
  input: z.object({
    accountTypeIds: z
      .array(z.uuid())
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length, {
        error: "An account type is listed twice. Reload the page.",
      }),
    graduatingTypeId: z.uuid().nullable(),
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
    const named = [...input.accountTypeIds, input.graduatingTypeId];
    if (!named.every((id) => id === null || live.has(id))) {
      throw new NotFound("That account type");
    }
    for (const { id } of types) {
      const at = input.accountTypeIds.indexOf(id);
      await tx
        .update(accountTypes)
        .set({
          graduationPlace: at < 0 ? null : at + 1,
          graduatesTo: id === input.graduatingTypeId,
        })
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
 * Gives each member the "Graduating makes members" status for this term or a
 * later one. Earlier terms never change, and a member who already has the
 * status is left alone.
 */
export const graduateMembers = defineAction({
  name: "members.graduate",
  input: z.object({
    memberIds: z.array(z.uuid()).min(1).max(2000),
    termId: z.uuid(),
  }),
  permission: "change-a-members-status",
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const current = await termForToday(tx);
    const open = current ? await termsFrom(tx, current.id) : [];
    // Placeholder copy, not yet worded by the designer.
    if (!open.some((t) => t.id === input.termId)) {
      throw new InvalidInput("termId", "Choose this term or a later one.");
    }
    const { graduatingTypeId } = await getGraduationOrder(tx);
    if (!graduatingTypeId) {
      throw new InvalidInput("", "Set what graduating makes members first.");
    }

    const ids = [...new Set(input.memberIds)];
    await lockMembers(tx, ids);
    const found = await tx
      .select({ ...memberNameColumns, id: members.id })
      .from(members)
      .where(inArray(members.id, ids));
    if (found.length !== ids.length) throw new NotFound("That member");

    // A term with no status recorded yet starts from this term's.
    const rows = await tx
      .select()
      .from(memberAccountTypes)
      .where(
        and(
          inArray(memberAccountTypes.memberId, ids),
          inArray(memberAccountTypes.termId, [current!.id, input.termId]),
        ),
      );
    const statusIn = new Map(
      rows.map((r) => [`${r.termId}/${r.memberId}`, r.accountTypeId]),
    );
    const changing = found.filter(
      (m) =>
        (statusIn.get(`${input.termId}/${m.id}`) ??
          statusIn.get(`${current!.id}/${m.id}`)) !== graduatingTypeId,
    );
    if (changing.length) {
      await tx
        .insert(memberAccountTypes)
        .values(
          changing.map((m) => ({
            memberId: m.id,
            termId: input.termId,
            accountTypeId: graduatingTypeId,
          })),
        )
        .onConflictDoUpdate({
          target: [memberAccountTypes.memberId, memberAccountTypes.termId],
          set: { accountTypeId: graduatingTypeId },
        });
      await followAccountTypes(
        tx,
        changing.map((m) => m.id),
      );
    }
    return {
      graduated: changing.map((m) => m.id),
      names: changing.map((m) => ({ id: m.id, name: memberName(m) })),
    };
  },
  audit: (_input, result) =>
    result.names.map((m) => ({
      summary: "Graduated a member",
      recordType: "member",
      recordId: m.id,
      recordName: m.name,
    })),
});
