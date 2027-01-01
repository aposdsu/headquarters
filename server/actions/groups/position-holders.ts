import { changedSince } from "../changed-since.ts";
import { InvalidInput, NotFound, defineAction } from "../define.ts";
import { CHANGED_MEANWHILE } from "../../../lib/event-changes.ts";
import { changedPositionKey } from "../../../lib/position-changes.ts";
import { z } from "zod";
import { members, positionHolders, positions, terms } from "../../db/schema.ts";
import { and, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { refuseDeleted } from "../not-deleted.ts";
import {
  deleteEnded,
  giveHoldings,
  keepEnded,
} from "../../position-holdings.ts";
import { syncTransition, transitionsOn } from "../../transitions.ts";
import { loadPositionNames } from "../../position-names.ts";
import type { Database } from "../../db/index.ts";
import { lockPosition } from "../position-changes.ts";
import { openTerms } from "../../position-terms.ts";
import { loadMemberNames } from "../../members/name.ts";
import { listed } from "../../../lib/included-types.ts";
import { FEATURE, PERMISSION, audit, calledNow } from "./group-action-setup.ts";

/** Refuses holders chosen from a page that no longer shows who holds a position. */
function refuseChangedHolders(
  sent: { positionId: string; memberIds: string[]; loaded?: string[] }[],
  held: { positionId: string; memberId: string }[],
) {
  // One order, so the same people compare as the same.
  const each = (of: (p: (typeof sent)[number]) => string[] | undefined) =>
    Object.fromEntries(
      sent.map((p) => [p.positionId, of(p) && [...new Set(of(p))].sort()]),
    );
  const current = each((p) =>
    held.filter((h) => h.positionId === p.positionId).map((h) => h.memberId),
  );
  const clashes = changedSince(
    each((p) => p.memberIds),
    each((p) => p.loaded),
    current,
  );
  if (!clashes.length) return;
  throw new InvalidInput("", CHANGED_MEANWHILE, {
    "": [CHANGED_MEANWHILE],
    ...Object.fromEntries(
      clashes.map((id) => [changedPositionKey(id), current[id]!]),
    ),
  });
}

/**
 * What Assign positions saves: for each position listed, its holders in the
 * term become exactly these members. Other terms and positions aren't touched.
 * `loaded` is who the page showed holding it: when someone else has changed
 * that since, nothing is saved, and the answer says who holds it now.
 */
export const setPositionHolders = defineAction({
  name: "groups.assign-positions",
  input: z
    .object({
      termId: z.uuid(),
      positions: z
        .array(
          z
            .object({
              positionId: z.uuid(),
              memberIds: z.array(z.uuid()).max(50),
              loaded: z.array(z.uuid()).optional(),
              // Who, of those taken off, should never have held it.
              addedByMistake: z.array(z.uuid()).max(50).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(500),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: "assign-positions",
  run: async ({ tx, actor, input }) => {
    const [term] = await tx
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const positionIds = [...new Set(input.positions.map((p) => p.positionId))];
    // Someone who held one before their account was deleted keeps it.
    const held = await tx
      .select({
        positionId: positionHolders.positionId,
        memberId: positionHolders.memberId,
      })
      .from(positionHolders)
      .where(
        and(
          eq(positionHolders.termId, term.id),
          inArray(positionHolders.positionId, positionIds),
        ),
      );
    refuseChangedHolders(input.positions, held);
    const holds = new Set(held.map((h) => `${h.positionId} ${h.memberId}`));
    await refuseDeleted(
      tx,
      input.positions.flatMap((p) =>
        p.memberIds.filter((id) => !holds.has(`${p.positionId} ${id}`)),
      ),
    );
    const memberIds = [...new Set(input.positions.flatMap((p) => p.memberIds))];
    const live = await tx
      .select({ id: positions.id })
      .from(positions)
      .where(
        and(inArray(positions.id, positionIds), isNull(positions.deletedAt)),
      )
      .for("update");
    for (const id of positionIds) {
      if (!live.some((p) => p.id === id)) await positionIn(tx, id, term.id);
    }
    const known = memberIds.length
      ? await tx
          .select({ id: members.id })
          .from(members)
          .where(inArray(members.id, memberIds))
      : [];
    if (known.length !== memberIds.length) throw new NotFound("That member");

    const key = (h: { positionId: string; memberId: string }) =>
      `${h.positionId} ${h.memberId}`;
    const rows = input.positions.flatMap((p) =>
      [...new Set(p.memberIds)].map((memberId) => ({
        positionId: p.positionId,
        memberId,
        termId: term.id,
      })),
    );
    // Everyone but those chosen, who keep the day they were given it.
    const gone = await tx
      .delete(positionHolders)
      .where(
        and(
          eq(positionHolders.termId, term.id),
          inArray(positionHolders.positionId, positionIds),
          ...input.positions.flatMap((p) =>
            p.memberIds.length
              ? or(
                  ne(positionHolders.positionId, p.positionId),
                  notInArray(positionHolders.memberId, p.memberIds),
                )
              : [],
          ),
        ),
      )
      .returning();
    const mistakes = new Set(
      input.positions.flatMap((p) =>
        (p.addedByMistake ?? []).map((memberId) =>
          key({ positionId: p.positionId, memberId }),
        ),
      ),
    );
    await keepEnded(tx, gone, (h) => mistakes.has(key(h)));
    await giveHoldings(tx, rows);
    if (await transitionsOn(tx, actor.memberId)) {
      const called = await loadPositionNames(tx);
      for (const { id } of live) {
        await syncTransition(tx, { id, called: called.get(id)! }, term.id);
      }
    }
    return term;
  },
  audit: (_input, term) => ({
    summary: "Assigned positions",
    recordType: "term",
    recordId: term.id,
    recordName: term.name,
  }),
});

/**
 * A position whose holders in a term are being changed. Only one that isn't
 * disabled can have them this term or later. A term that's over is a record,
 * and a disabled position's can be corrected like any other. `notAdded` says
 * what the refusal means for who was chosen.
 */
async function positionIn(
  tx: Database,
  positionId: string,
  termId: string,
  notAdded: () => Promise<string> = async () => ".",
) {
  const { id, name, groupId, disabledAt } = await lockPosition(tx, positionId);
  const [term] = await tx.select().from(terms).where(eq(terms.id, termId));
  if (!term) throw new NotFound("That term");
  const over = !(await openTerms(tx)).some((t) => t.id === term.id);
  if (disabledAt && !over) {
    throw new InvalidInput("", `${name} was disabled${await notAdded()}`);
  }
  return { id, name, groupId, called: await calledNow(tx, id), over };
}

/**
 * Adds holders to one position for a term, keeping the ones it has. For a term
 * that's over they're only on its record: it gives them nothing.
 */
export const addHolders = defineAction({
  name: "groups.add-holders",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberIds: z.array(z.uuid()).min(1).max(50),
      /** The day they were given it, for a term that's over: Undo sends it. */
      heldFrom: z.iso.date().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  // A position whose override takes "Change permissions" away takes it from
  // whoever is added to it.
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const ids = [...new Set(input.memberIds)];
    await refuseDeleted(tx, ids);
    const { over, ...position } = await positionIn(
      tx,
      input.positionId,
      input.termId,
      async () => {
        const names = await loadMemberNames(tx, ids);
        const who = listed([...names.values()].map((m) => m.name).sort());
        return `, so ${who} ${names.size === 1 ? "wasn't" : "weren't"} added.`;
      },
    );
    if (input.heldFrom && !over) {
      throw new InvalidInput("heldFrom", "Only a past term takes a day.");
    }
    const known = await tx
      .select({ id: members.id })
      .from(members)
      .where(inArray(members.id, ids));
    if (known.length !== ids.length) throw new NotFound("That member");
    await giveHoldings(
      tx,
      ids.map((memberId) => ({
        positionId: position.id,
        memberId,
        termId: input.termId,
        ...(input.heldFrom && { heldFrom: input.heldFrom }),
      })),
    );
    // Whether the ones added are in a transition, for the page to say so.
    const transition =
      (await transitionsOn(tx, actor.memberId)) &&
      (await syncTransition(tx, position, input.termId));
    return { ...position, transition };
  },
  audit: (_input, position) =>
    audit("Added holders to a position", "position", position),
});

/**
 * Takes one person off a position for a term, at once; other terms keep that
 * they held it. When this one is running HQ keeps the dates they held it,
 * unless they were added by mistake.
 */
export const removeHolder = defineAction({
  name: "groups.remove-holder",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberId: z.uuid(),
      addedByMistake: z.boolean().optional(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const position = await positionIn(tx, input.positionId, input.termId);
    const gone = await tx
      .delete(positionHolders)
      .where(
        and(
          eq(positionHolders.positionId, position.id),
          eq(positionHolders.termId, input.termId),
          eq(positionHolders.memberId, input.memberId),
        ),
      )
      .returning();
    if (!input.addedByMistake) await keepEnded(tx, gone);
    if (gone.length && (await transitionsOn(tx, actor.memberId))) {
      await syncTransition(tx, position, input.termId);
    }
    return {
      ...position,
      removed: gone.length > 0,
      /** What putting them back on a past term's record needs. */
      heldFrom: gone[0]?.heldFrom ?? null,
    };
  },
  audit: (_input, position) =>
    position.removed
      ? audit("Removed a holder from a position", "position", position)
      : null,
});

/**
 * Takes away the record that someone held a position, for one who was added by
 * mistake and nobody said so when taking them off. What anyone may do doesn't
 * change.
 */
export const removeEndedHolding = defineAction({
  name: "groups.remove-ended-holding",
  input: z
    .object({
      positionId: z.uuid(),
      termId: z.uuid(),
      memberId: z.uuid(),
      until: z.iso.date(),
    })
    .strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    // Also while it's disabled: this is only ever about the past.
    const { id, name } = await lockPosition(tx, input.positionId);
    const called = await calledNow(tx, id);
    return { id, name, called, removed: await deleteEnded(tx, input) };
  },
  audit: (_input, position) =>
    position.removed
      ? audit(
          "Removed the record that someone held a position",
          "position",
          position,
        )
      : null,
});
