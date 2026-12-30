import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { systemAdminPreferences } from "./db/schema.ts";
import { rowsPerPage } from "./table-preferences.ts";

// A system admin's own display choices that follow them to every device, as
// members' do. Each is named here with its schema and the value they have
// until they choose. Only the signed-in system admin's own are read or saved:
// callers pass the id from their checked visit.

const systemAdminPreferenceList = {
  "stored-files-rows": { schema: rowsPerPage, default: 50 },
} as const satisfies Record<string, { schema: z.ZodType; default: unknown }>;

export type SystemAdminPreferenceName = keyof typeof systemAdminPreferenceList;
export type SystemAdminPreferenceValue<N extends SystemAdminPreferenceName> =
  z.output<(typeof systemAdminPreferenceList)[N]["schema"]>;

export function isSystemAdminPreferenceName(
  name: string,
): name is SystemAdminPreferenceName {
  return Object.hasOwn(systemAdminPreferenceList, name);
}

/** Their saved value, or the default when there's none or it no longer fits. */
export async function getSystemAdminPreference<
  N extends SystemAdminPreferenceName,
>(
  db: Database,
  systemAdminId: string,
  name: N,
): Promise<SystemAdminPreferenceValue<N>> {
  const [row] = await db
    .select({ value: systemAdminPreferences.value })
    .from(systemAdminPreferences)
    .where(
      and(
        eq(systemAdminPreferences.systemAdminId, systemAdminId),
        eq(systemAdminPreferences.name, name),
      ),
    );
  const entry: { schema: z.ZodType; default: unknown } =
    systemAdminPreferenceList[name];
  const parsed = row ? entry.schema.safeParse(row.value) : null;
  return (
    parsed?.success ? parsed.data : entry.default
  ) as SystemAdminPreferenceValue<N>;
}

/**
 * Saves one of their choices. Returns false, saving nothing, for a name HQ
 * doesn't keep or a value that doesn't fit it.
 */
export async function saveSystemAdminPreference(
  db: Database,
  systemAdminId: string,
  name: string,
  value: unknown,
): Promise<boolean> {
  if (!isSystemAdminPreferenceName(name)) return false;
  const parsed = systemAdminPreferenceList[name].schema.safeParse(value);
  if (!parsed.success) return false;
  await db
    .insert(systemAdminPreferences)
    .values({ systemAdminId, name, value: parsed.data })
    .onConflictDoUpdate({
      target: [
        systemAdminPreferences.systemAdminId,
        systemAdminPreferences.name,
      ],
      set: { value: parsed.data, updatedAt: now() },
    });
  return true;
}
