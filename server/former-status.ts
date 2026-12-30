import { asc, isNull } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accountTypes } from "./db/schema.ts";

// Former members are the ones whose status is the chapter's Alumni.

const CALLED_ALUMNI = /^(alumn(i|us|a|ae|is)|alums?)$/i;

export const calledAlumni = (type: { name: string; pluralName: string }) =>
  CALLED_ALUMNI.test(type.name.trim()) ||
  CALLED_ALUMNI.test(type.pluralName.trim());

/** The live account type called Alumni, or null when there's none. */
export async function formerType(
  db: Database,
): Promise<{ id: string; name: string; pluralName: string } | null> {
  const types = await db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      pluralName: accountTypes.pluralName,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
  return types.find(calledAlumni) ?? null;
}

/** That type's id: how former members are told from current ones. */
export async function formerStatus(db: Database): Promise<string | null> {
  return (await formerType(db))?.id ?? null;
}
