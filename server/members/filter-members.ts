import type { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import type { Access } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";
import { filterSchema } from "./saved-filters.ts";
import { matches } from "./table-view.ts";
import { canOpenOfficerTable, loadOfficerTable } from "./table.ts";

/**
 * The members, in the table's order, a filter covers for this officer: the rows
 * the officer table shows for it. It applies the table's own `matches` to what
 * the officer may see, so a saved filter and the table never disagree, and a
 * column the officer can't see can't narrow it. Someone who can't open the
 * officer table gets no one.
 */
export async function filterMembers(
  db: Database,
  access: Access,
  filter: z.input<typeof filterSchema>,
): Promise<string[]> {
  if (!canOpenOfficerTable(access)) return [];
  const table = await loadOfficerTable(
    db,
    access,
    await profileViewer(db, access),
  );
  const whole = filterSchema.parse(filter);
  const at = now().getTime();
  return table.members
    .filter((m) => matches(m, table.columns, whole, "", at))
    .map((m) => m.id);
}
