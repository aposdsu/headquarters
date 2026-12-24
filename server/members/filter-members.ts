import type { z } from "zod";
import { heldThroughBreaks, loadReach } from "../audience.ts";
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
 * the officer may see, so a saved filter and the table agree, and a
 * column the officer can't see can't narrow it. Positions are the one
 * difference: the table goes by the term, while this goes by who holds them
 * now, or over a break who had them last. Someone who can't open the officer
 * table gets no one.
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
  const reach = await loadReach(db, ...(await heldThroughBreaks(db)));
  const holding = new Map<string, string[]>();
  for (const [key, holders] of reach.members) {
    const [kind, id] = key.split(":") as [string, string];
    if (kind !== "position") continue;
    for (const memberId of holders) {
      holding.set(memberId, [...(holding.get(memberId) ?? []), id]);
    }
  }
  return table.members
    .map((m) => ({ ...m, positionIds: holding.get(m.id) ?? [] }))
    .filter((m) => matches(m, table.columns, whole, "", at))
    .map((m) => m.id);
}
