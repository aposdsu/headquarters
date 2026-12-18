import { differenceInCalendarDays, parseISO } from "date-fns";
import { and, eq, gte, lte } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { terms } from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { HOME_BLOCKS, type HomeBlockId } from "./home-block-list.ts";
import { ALWAYS_SHOWN } from "./menu.ts";
import { getMenuSettings } from "./menu-settings.ts";
import type { Access } from "./permissions/check.ts";
import { getPreference, type PreferenceValue } from "./preferences.ts";

export { HOME_BLOCKS, type HomeBlockId } from "./home-block-list.ts";

export type HomeBlock = { id: HomeBlockId; name: string; shown: boolean };

/**
 * Puts the blocks the member can have in their order: the ones they've
 * placed first, as saved, then any the saved order doesn't know (added to HQ
 * since) in the starting order. A block they hid is not shown, unless that
 * would leave nothing on their home page.
 */
export function arrangeBlocks(
  saved: PreferenceValue<"home-blocks">,
  available: readonly HomeBlockId[],
): HomeBlock[] {
  const name = new Map<string, string>(HOME_BLOCKS.map((b) => [b.id, b.name]));
  const can = new Set(available);
  const order = [
    ...saved.order.filter((id) => can.has(id)),
    ...available.filter((id) => !saved.order.includes(id)),
  ];
  const blocks = order.map((id) => ({
    id,
    name: name.get(id)!,
    shown: !saved.hidden.includes(id),
  }));
  return blocks.some((b) => b.shown)
    ? blocks
    : blocks.map((b) => ({ ...b, shown: true }));
}

/** The blocks as a member who hasn't customized sees them: every one shown. */
export function startingBlocks(blocks: readonly { id: HomeBlockId }[]) {
  return arrangeBlocks(
    { order: [], hidden: [] },
    HOME_BLOCKS.map((b) => b.id).filter((id) =>
      blocks.some((b) => b.id === id),
    ),
  );
}

/**
 * The blocks on this member's home, in their order, and whether each is
 * shown. A block is left out while its feature is off for the member or the
 * chapter hides its page from the menu. While Customize home is off, every
 * member has the starting order.
 */
export async function homeBlocks(
  db: Database,
  access: Access,
): Promise<HomeBlock[]> {
  const [customizing, menu] = await Promise.all([
    isOn(db, "home-page", access),
    getMenuSettings(db),
  ]);
  const available: HomeBlockId[] = [];
  for (const { id, feature, page } of HOME_BLOCKS) {
    const hiddenByChapter =
      menu.hidden.includes(page) && !ALWAYS_SHOWN.has(page);
    if (!hiddenByChapter && (await isOn(db, feature, access))) {
      available.push(id);
    }
  }
  const saved = customizing
    ? await getPreference(db, access, "home-blocks")
    : { order: [], hidden: [] };
  return arrangeBlocks(saved, available);
}

/**
 * The term line above Home's blocks: the term's name, and the week of it
 * today is. Between terms it's the term marked current, with no week.
 */
export async function homeTermLine(db: Database): Promise<{
  name: string;
  week: { number: number; of: number } | null;
} | null> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [dated] = await db
    .select({
      name: terms.name,
      startsOn: terms.startsOn,
      endsOn: terms.endsOn,
    })
    .from(terms)
    .where(and(lte(terms.startsOn, today), gte(terms.endsOn, today)));
  if (dated) {
    const first = parseISO(dated.startsOn);
    return {
      name: dated.name,
      week: {
        number:
          Math.floor(differenceInCalendarDays(parseISO(today), first) / 7) + 1,
        of: Math.ceil(
          (differenceInCalendarDays(parseISO(dated.endsOn), first) + 1) / 7,
        ),
      },
    };
  }
  const [current] = await db
    .select({ name: terms.name })
    .from(terms)
    .where(eq(terms.isCurrent, true));
  return current ? { name: current.name, week: null } : null;
}
