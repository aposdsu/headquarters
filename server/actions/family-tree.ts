import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  families,
  familyLinks,
  lineFamilies,
  members,
} from "../db/schema.ts";
import { SIGHT_SETTING, whatPnmsSee } from "../family-sight.ts";
import {
  indexTree,
  type TreeIndex,
  type TreeLink,
} from "../../lib/family-tree.ts";
import {
  loadMemberNames,
  loadNamesOrFormer,
  type MemberName,
} from "../members/name.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { defineAction, Forbidden, InvalidInput, NotFound } from "./define.ts";

// The family tree's changes: who is whose big and little, and the families
// lines are put in, and what PNMs see of them. A save that would make someone
// their own ancestor is refused.

const FEATURE = "family-tree";
const EDIT = "edit-the-family-tree";
const MANAGE = "manage-families";

const MAX_LINKS = 100;

const linked = z
  .array(z.object({ memberId: z.uuid(), official: z.boolean() }).strict())
  .max(MAX_LINKS);

/** One change to the tree at a time, so two can't make a loop between them. */
const lockTree = (tx: Database) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('family-tree'))`);

/** Every link, in the order made. */
const allLinks = (db: Database): Promise<TreeLink[]> =>
  db
    .select({
      bigId: familyLinks.bigId,
      littleId: familyLinks.littleId,
      official: familyLinks.official,
    })
    .from(familyLinks)
    .orderBy(familyLinks.seq);

/** Just enough of the tree for the rules: the links and who is in them. */
function rules(links: TreeLink[]): TreeIndex {
  const ids = new Set(links.flatMap((l) => [l.bigId, l.littleId]));
  return indexTree({
    people: [...ids].map((id) => ({
      id,
      name: "",
      firstName: "",
      initials: "",
      pronouns: null,
      photoUrl: null,
      status: null,
      pnmClass: null,
      classStart: null,
      order: 0,
    })),
    links,
    families: [],
    lineFamilies: {},
  });
}

async function names(tx: Database, ids: string[]) {
  const found = await loadMemberNames(tx, ids);
  if (ids.some((id) => !found.has(id))) throw new NotFound("That member");
  return found as Map<string, MemberName>;
}

const ownBig = "A member can't be their own big.";

type Named = Pick<MemberName, "name" | "firstName">;

const below = (big: Named, little: Named) =>
  `${big.name} can't be ${little.firstName}'s big, because ${big.firstName} is already below ${little.firstName} in the tree.`;

/**
 * Replaces one side of a member's links: their bigs ("bigs") or their littles.
 * Returns whether anything changed, and the member.
 */
async function replaceLinks(
  tx: Database,
  side: "bigs" | "littles",
  memberId: string,
  wanted: { memberId: string; official: boolean }[],
) {
  await lockTree(tx);
  const ids = wanted.map((w) => w.memberId);
  if (ids.includes(memberId)) throw new InvalidInput(side, ownBig);
  if (new Set(ids).size !== ids.length) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput(side, "Each member can be added once.");
  }
  const people = await names(tx, [memberId, ...ids]);
  const member = people.get(memberId)!;
  const [own, other] =
    side === "bigs"
      ? (["littleId", "bigId"] as const)
      : (["bigId", "littleId"] as const);

  const links = await allLinks(tx);
  const tree = rules(links);
  for (const id of ids) {
    const [big, little] = side === "bigs" ? [id, memberId] : [memberId, id];
    if (tree.isBelow(big, little)) {
      const said = await loadNamesOrFormer(tx, [big, little]);
      throw new InvalidInput(side, below(said.get(big)!, said.get(little)!));
    }
  }

  const before = new Map(
    links.filter((l) => l[own] === memberId).map((l) => [l[other], l.official]),
  );
  const gone = [...before.keys()].filter((id) => !ids.includes(id));
  if (gone.length) {
    await tx
      .delete(familyLinks)
      .where(
        and(eq(familyLinks[own], memberId), inArray(familyLinks[other], gone)),
      );
  }
  let changed = gone.length > 0;
  for (const link of wanted) {
    if (before.get(link.memberId) === link.official) continue;
    changed = true;
    const row =
      side === "bigs"
        ? { bigId: link.memberId, littleId: memberId }
        : { bigId: memberId, littleId: link.memberId };
    await tx
      .insert(familyLinks)
      .values({ ...row, official: link.official })
      .onConflictDoUpdate({
        target: [familyLinks.bigId, familyLinks.littleId],
        set: { official: link.official },
      });
  }

  // Whoever now has an official big is in that big's line, so their own line
  // is gone, and so is the family it was in.
  const official = wanted.filter((w) => w.official).map((w) => w.memberId);
  const nowBelow =
    side === "bigs" ? (official.length ? [memberId] : []) : official;
  if (nowBelow.length) {
    await tx.delete(lineFamilies).where(inArray(lineFamilies.rootId, nowBelow));
  }
  return { id: memberId, name: member.name, changed, official };
}

export const setBigs = defineAction({
  name: "family-tree.set-bigs",
  input: z
    .object({
      memberId: z.uuid(),
      bigs: linked,
      /** The new line's family, when no official big is left. */
      familyId: z.uuid().nullable().optional(),
    })
    .strict(),
  permission: EDIT,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const result = await replaceLinks(tx, "bigs", input.memberId, input.bigs);
    if (input.familyId === undefined || result.official.length > 0) {
      return result;
    }
    const [row] = await tx
      .select({ familyId: lineFamilies.familyId })
      .from(lineFamilies)
      .where(eq(lineFamilies.rootId, input.memberId));
    if ((row?.familyId ?? null) === input.familyId) return result;
    // Moving a line between families is its own permission.
    if (!can(await loadAccess(tx, actor.memberId), MANAGE)) {
      throw new Forbidden();
    }
    await putLines(tx, input.familyId, [input.memberId]);
    return { ...result, changed: true };
  },
  audit: (_input, result) =>
    result.changed
      ? {
          summary: "Changed bigs",
          recordType: "member",
          recordId: result.id,
          recordName: result.name,
        }
      : null,
});

export const setLittles = defineAction({
  name: "family-tree.set-littles",
  input: z.object({ memberId: z.uuid(), littles: linked }).strict(),
  permission: EDIT,
  feature: FEATURE,
  run: async ({ tx, input }) =>
    replaceLinks(tx, "littles", input.memberId, input.littles),
  audit: (_input, result) =>
    result.changed
      ? {
          summary: "Changed littles",
          recordType: "member",
          recordId: result.id,
          recordName: result.name,
        }
      : null,
});

// Families.

const name = z
  .string()
  .trim()
  .min(1, "Give it a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

const lineIds = z.array(z.uuid()).max(500);

async function checkFamilyName(tx: Database, value: string, self?: string) {
  const [taken] = await tx
    .select({ id: families.id, name: families.name })
    .from(families)
    .where(sql`lower(${families.name}) = lower(${value})`);
  if (taken && taken.id !== self) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput(
      "name",
      `There's already a family called ${taken.name}.`,
    );
  }
}

/** Puts these lines in a family, or in No family. */
async function putLines(
  tx: Database,
  familyId: string | null,
  rootIds: string[],
) {
  if (rootIds.length === 0) return;
  if (familyId === null) {
    await tx.delete(lineFamilies).where(inArray(lineFamilies.rootId, rootIds));
    return;
  }
  const [family] = await tx
    .select({ id: families.id })
    .from(families)
    .where(eq(families.id, familyId));
  if (!family) throw new NotFound("That family");
  await tx
    .insert(lineFamilies)
    .values(rootIds.map((rootId) => ({ rootId, familyId })))
    .onConflictDoUpdate({
      target: lineFamilies.rootId,
      set: { familyId },
    });
}

/** Makes this family's lines exactly these, each named by who starts it. */
async function setLines(tx: Database, familyId: string, wanted: string[]) {
  const ids = [...new Set(wanted)];
  if (ids.length) {
    const found = await tx
      .select({ id: members.id })
      .from(members)
      .where(inArray(members.id, ids));
    if (found.length !== ids.length) throw new NotFound("That member");
    const tree = rules(await allLinks(tx));
    if (ids.some((id) => tree.primaryBig(id) !== null)) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput(
        "lineIds",
        "Choose members who start a line: they have no official big.",
      );
    }
  }
  await tx
    .delete(lineFamilies)
    .where(
      ids.length
        ? and(
            eq(lineFamilies.familyId, familyId),
            notInArray(lineFamilies.rootId, ids),
          )
        : eq(lineFamilies.familyId, familyId),
    );
  await putLines(tx, familyId, ids);
}

const familyAudit = (
  summary: string,
  family: { id: string; name: string },
) => ({
  summary,
  recordType: "family",
  recordId: family.id,
  recordName: family.name,
});

/** The form sends a new key each time it opens, so sending it twice makes one family. */
export const createFamily = defineAction({
  name: "families.create",
  input: z.object({ name, lineIds, idempotencyKey: z.uuid() }).strict(),
  permission: MANAGE,
  feature: FEATURE,
  once: ({ idempotencyKey: id, ...input }) => ({ id, ...input }),
  run: async ({ tx, input }) => {
    await lockTree(tx);
    const id = input.idempotencyKey;
    const [already] = await tx
      .select({ id: families.id, name: families.name })
      .from(families)
      .where(eq(families.id, id));
    if (already) return { ...already, created: false };
    await checkFamilyName(tx, input.name);
    const [made] = await tx
      .insert(families)
      .values({ id, name: input.name })
      .returning({ id: families.id, name: families.name });
    await setLines(tx, id, input.lineIds);
    return { ...made, created: true };
  },
  audit: (_input, family) =>
    family.created ? familyAudit("Added a family", family) : null,
});

export const updateFamily = defineAction({
  name: "families.update",
  input: z.object({ familyId: z.uuid(), name, lineIds }).strict(),
  permission: MANAGE,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    await lockTree(tx);
    await checkFamilyName(tx, input.name, input.familyId);
    const [family] = await tx
      .update(families)
      .set({ name: input.name })
      .where(eq(families.id, input.familyId))
      .returning({ id: families.id, name: families.name });
    if (!family) throw new NotFound("That family");
    await setLines(tx, family.id, input.lineIds);
    return family;
  },
  audit: (_input, family) => familyAudit("Changed a family", family),
});

/** The family's lines move to No family; nobody's bigs or littles change. */
export const deleteFamily = defineAction({
  name: "families.delete",
  input: z.object({ familyId: z.uuid() }).strict(),
  permission: MANAGE,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    await lockTree(tx);
    const [family] = await tx
      .delete(families)
      .where(eq(families.id, input.familyId))
      .returning({ id: families.id, name: families.name });
    if (!family) throw new NotFound("That family");
    return family;
  },
  audit: (_input, family) => familyAudit("Deleted a family", family),
});

/** Shows PNMs families, or lines with every big and little, or hides them. */
export const setWhatPnmsSee = defineAction({
  name: "chapter-settings.set-what-pnms-see",
  input: z
    .object({ what: z.enum(["families", "lines"]), shown: z.boolean() })
    .strict(),
  permission: MANAGE,
  feature: FEATURE,
  run: async ({ tx, input: { what, shown } }) => {
    if ((await whatPnmsSee(tx))[what] === shown) return null;
    const value = String(shown);
    await tx
      .insert(chapterSettings)
      .values({ name: SIGHT_SETTING[what], value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    return { shown };
  },
  audit: ({ what }, change) =>
    change && {
      summary: `${change.shown ? "Showed" : "Hid"} ${
        what === "families" ? "families" : "lines, bigs and littles"
      } ${change.shown ? "to" : "from"} PNMs`,
      recordType: "chapter-settings",
      recordId: "chapter",
      recordName: "What PNMs see",
    },
});
