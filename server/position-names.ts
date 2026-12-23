import { asc, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { groups, positions } from "./db/schema.ts";

/**
 * What each position is called where only its name shows, by id, in name
 * order. One whose name another position in the chapter has too comes with its
 * group, "President (Executive Board)", since a reader can't tell which it is
 * otherwise. All of them are read at once: it's a short list, and every name
 * has to be compared with the rest.
 */
export async function loadPositionNames(
  db: Database,
  { deleted = true }: { deleted?: boolean } = {},
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      id: positions.id,
      name: positions.name,
      group: groups.name,
      deletedAt: positions.deletedAt,
    })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .orderBy(asc(positions.name), asc(groups.name));
  const byName = Map.groupBy(rows, (p) => p.name.toLowerCase());
  return new Map(
    rows
      .filter((p) => deleted || !p.deletedAt)
      .map((p) => {
        // One that's deleted is still named on what was sent to it, but a
        // position in the chapter isn't mistaken for it.
        const shared = byName
          .get(p.name.toLowerCase())!
          .some((other) => other !== p && (p.deletedAt || !other.deletedAt));
        return [p.id, shared ? `${p.name} (${p.group})` : p.name];
      }),
  );
}
