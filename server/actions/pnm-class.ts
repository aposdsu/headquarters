import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { members, pnmClassCorrections, terms } from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { pnmClasses } from "../members/pnm-class.ts";
import { defineAction, NotFound } from "./define.ts";

/**
 * Corrects a member's PNM class: to one of HQ's terms, to none (`termId`
 * null), or, with no correction, back to the one HQ works out or imported.
 * It needs what every other officer-kept detail on a profile does.
 */
export const correctPnmClass = defineAction({
  name: "members.correct-pnm-class",
  input: z
    .object({
      memberId: z.uuid(),
      correction: z.object({ termId: z.uuid().nullable() }).strict().nullable(),
    })
    .strict(),
  permission: "manage-the-roster",
  feature: "roster",
  run: async ({ tx, input: { memberId, correction } }) => {
    const [member] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(and(eq(members.id, memberId), isNull(members.deletedAt)))
      .for("update");
    if (!member) throw new NotFound("That member");
    const shown = async () =>
      (await pnmClasses(tx, [memberId])).get(memberId) ?? "none";
    const from = await shown();
    const [before] = await tx
      .select({ termId: pnmClassCorrections.termId })
      .from(pnmClassCorrections)
      .where(eq(pnmClassCorrections.memberId, memberId));
    const changed = before?.termId !== correction?.termId;
    if (!correction) {
      await tx
        .delete(pnmClassCorrections)
        .where(eq(pnmClassCorrections.memberId, memberId));
    } else {
      const { termId } = correction;
      if (termId) {
        // Held, so it can't be deleted meanwhile.
        const [term] = await tx
          .select({ id: terms.id })
          .from(terms)
          .where(eq(terms.id, termId))
          .for("key share");
        if (!term) throw new NotFound("That term");
      }
      await tx
        .insert(pnmClassCorrections)
        .values({ memberId, termId })
        .onConflictDoUpdate({
          target: pnmClassCorrections.memberId,
          set: { termId },
        });
    }
    return {
      id: member.id,
      name: memberName(member),
      from,
      to: await shown(),
      changed,
    };
  },
  audit: ({ correction }, member) =>
    member.changed
      ? {
          summary:
            member.from !== member.to
              ? `Changed a member's PNM class from ${member.from} to ${member.to}`
              : correction
                ? `Set a member's PNM class to ${member.to}, as it was`
                : `Undid the correction to a member's PNM class, still ${member.to}`,
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});
