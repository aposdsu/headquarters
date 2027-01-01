import { z } from "zod";
import type { Database } from "../../db/index.ts";
import { loadPositionNames } from "../../position-names.ts";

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
