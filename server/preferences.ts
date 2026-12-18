import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "./actions/define.ts";
import type { Database } from "./db/index.ts";
import { memberPreferences } from "./db/schema.ts";

// A member's own display choices that follow them to every device. Each one is
// one entry below: its name, the zod schema its value must satisfy, and the
// value a member has until they choose. They are saved by `preferences.save`
// (server/actions/preferences.ts) and read with `getPreference`, which only
// ever reads the signed-in member's own.

/** One registry entry; the default has to satisfy its own schema. */
function preference<S extends z.ZodType>(schema: S, fallback: z.output<S>) {
  return { schema, default: fallback };
}

export const preferences = {
  "shared-files-view": preference(z.enum(["list", "icons"]), "list"),
};

export type PreferenceName = keyof typeof preferences;
export type PreferenceValue<N extends PreferenceName> = z.output<
  (typeof preferences)[N]["schema"]
>;

/** Whether `name` is registered; never true for a name an object inherits. */
export function isPreferenceName(name: string): name is PreferenceName {
  return Object.hasOwn(preferences, name);
}

/**
 * The member's saved value for `name`, or its default when they have none (or
 * what's stored no longer fits the schema). Takes the signed-in member, never
 * a member id, so nobody reads another member's choices.
 */
export async function getPreference<N extends PreferenceName>(
  db: Database,
  actor: Actor,
  name: N,
): Promise<PreferenceValue<N>> {
  const [row] = await db
    .select({ value: memberPreferences.value })
    .from(memberPreferences)
    .where(
      and(
        eq(memberPreferences.memberId, actor.memberId),
        eq(memberPreferences.name, name),
      ),
    );
  const entry: { schema: z.ZodType; default: unknown } = preferences[name];
  const parsed = row && entry.schema.safeParse(row.value);
  // The registry ties each name to its schema's output; TypeScript can't
  // follow that through a generic name.
  return (parsed?.success ? parsed.data : entry.default) as PreferenceValue<N>;
}
