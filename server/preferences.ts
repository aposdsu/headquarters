import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "./actions/define.ts";
import type { Database } from "./db/index.ts";
import { memberPreferences } from "./db/schema.ts";
import type { Feature } from "./features/list.ts";
import {
  AUDIT_COLUMNS,
  AUDIT_FIRST_COLUMNS,
  AUDIT_GROUPS,
} from "./audit-kinds.ts";
import { logView, rowsPerPage } from "./table-preferences.ts";
import { HOME_BLOCK_IDS, isHomeBlockId } from "./home-block-list.ts";

// A member's own display choices that follow them to every device. Each one is
// one entry below: its name, the zod schema its value must satisfy, and the
// value a member has until they choose. They are saved by `preferences.save`
// (server/actions/preferences.ts) and read with `getPreference`, which only
// ever reads the signed-in member's own.

/**
 * One registry entry; the default has to satisfy its own schema. A preference
 * that belongs to a feature still being built names its switch, and saving it
 * answers not found while the switch is off. `repair` runs on a stored value
 * before the schema reads it, for values that name things HQ no longer has.
 */
function preference<S extends z.ZodType>(
  schema: S,
  fallback: z.output<S>,
  options: { feature?: Feature; repair?: (stored: unknown) => unknown } = {},
) {
  return { schema, default: fallback, ...options };
}

// The order Home's blocks are in, and the ones the member hid. A block that
// is in neither is new to HQ and shows after the others, so `order` needn't
// name every block; at least one block of `order` stays shown.
const homeBlocks = z
  .object({
    order: z.array(z.enum(HOME_BLOCK_IDS)),
    hidden: z.array(z.enum(HOME_BLOCK_IDS)),
  })
  .superRefine(({ order, hidden }, ctx) => {
    const problem = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (new Set(order).size !== order.length) {
      problem("order", "Each block can be in the order once.");
    }
    if (new Set(hidden).size !== hidden.length) {
      problem("hidden", "Each block can be hidden once.");
    }
    if (hidden.some((id) => !order.includes(id))) {
      problem("hidden", "A hidden block has to be in the order.");
    }
    if (order.every((id) => hidden.includes(id))) {
      problem("hidden", "Keep at least one block on your home page.");
    }
  });

/** A stored home order without the blocks HQ no longer has, each once. */
function currentBlocks(stored: unknown): unknown {
  if (typeof stored !== "object" || stored === null) return stored;
  const keep = (ids: unknown) =>
    Array.isArray(ids)
      ? [
          ...new Set(
            ids.filter(
              (id): id is string => typeof id === "string" && isHomeBlockId(id),
            ),
          ),
        ]
      : ids;
  const { order, hidden } = stored as Record<string, unknown>;
  return { order: keep(order), hidden: keep(hidden) };
}

export const preferences = {
  "shared-files-view": preference(z.enum(["list", "icons"]), "list"),
  // The boxes of totals beside each of Money's tabs that has them.
  "who-owes-totals": preference(z.enum(["shown", "hidden"]), "shown"),
  "dues-and-fees-totals": preference(z.enum(["shown", "hidden"]), "shown"),
  // The box of totals beside one requirement's Progress and Credit tabs.
  "requirement-totals": preference(z.enum(["shown", "hidden"]), "shown"),
  // The Events page's filters sidebar (hidden or shown, and how wide) and how
  // wide its sign-ups and free time sidebar is.
  "events-sidebars": preference(
    z.object({
      filtersHidden: z.boolean(),
      filtersWidth: z.number().int().min(240).max(360),
      summaryWidth: z.number().int().min(240).max(360),
    }),
    { filtersHidden: false, filtersWidth: 296, summaryWidth: 296 },
  ),
  "home-blocks": preference(
    homeBlocks,
    { order: [...HOME_BLOCK_IDS], hidden: [] },
    { feature: "home-page", repair: currentBlocks },
  ),
  // Whether others see when they've read or are typing, and that they're online
  // (each hides others' from them too), the bar on every page, and joining an
  // event's chat by signing up.
  messages: preference(
    z.object({
      showSeen: z.boolean(),
      showOnline: z.boolean(),
      showBar: z.boolean(),
      joinEventChats: z.boolean(),
    }),
    { showSeen: true, showOnline: true, showBar: true, joinEventChats: false },
    { feature: "messages" },
  ),
  // How the audit log is laid out, and how many of its rows a page shows.
  "audit-log-view": preference(
    logView(AUDIT_COLUMNS, AUDIT_GROUPS),
    { rowHeight: "compact", group: "none", columns: [...AUDIT_FIRST_COLUMNS] },
    { feature: "audit-log" },
  ),
  "audit-log-rows": preference(rowsPerPage, 50, { feature: "audit-log" }),
  // They sent their first message, and were asked whether to turn push on.
  "messages-push-asked": preference(z.boolean(), false, {
    feature: "messages",
  }),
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
  return preferenceFrom(name, row?.value);
}

/** What a stored value means, for a query that reads it with something else. */
export function preferenceFrom<N extends PreferenceName>(
  name: N,
  stored: unknown,
): PreferenceValue<N> {
  const entry: {
    schema: z.ZodType;
    default: unknown;
    repair?: (stored: unknown) => unknown;
  } = preferences[name];
  // Null is what a join gives for no row.
  const parsed =
    stored === undefined || stored === null
      ? null
      : entry.schema.safeParse(entry.repair ? entry.repair(stored) : stored);
  // The registry ties each name to its schema's output; TypeScript can't
  // follow that through a generic name.
  return (parsed?.success ? parsed.data : entry.default) as PreferenceValue<N>;
}
