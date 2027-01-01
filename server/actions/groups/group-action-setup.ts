import { z } from "zod";
import type { Database } from "../../db/index.ts";
import { loadPositionNames } from "../../position-names.ts";

// Groups and positions: the chapter's groups, the positions in each, who
// holds each position in a term, and which group is the executive board (its
// position holders are the officers). Groups never sit inside other groups,
// so the inputs refuse any field they don't name. Deleting only marks a group
// or position deleted, and what was given to it goes. A position anyone has
// held is never deleted, only disabled, so past terms keep their records, and
// they keep the names it had (position-terms.ts). Changing who holds a position
// this term or next keeps its transition between them in step.

export const PERMISSION = "manage-groups-and-positions";
export const FEATURE = "groups-and-positions";

export const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

export type Named = { id: string; name: string };

export const audit = (
  summary: string,
  recordType: "group" | "position",
  record: { id: string; name: string; called?: string },
) => ({
  summary,
  recordType,
  recordId: record.id,
  recordName: record.called ?? record.name,
});

/** A position's name in the audit log, with its group when another has the name. */
export const calledNow = async (tx: Database, id: string) =>
  (await loadPositionNames(tx)).get(id)!;
