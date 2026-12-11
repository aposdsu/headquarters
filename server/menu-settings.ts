import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./db/index.ts";
import { chapterSettings } from "./db/schema.ts";
import { NO_MENU_SETTINGS, type MenuSettings } from "./menu.ts";

// The chapter's menu (Chapter settings › Menu, #66): its pages' order, the
// pages it hides and its links, kept as one row of chapter_settings so a
// change reads and writes it whole under a row lock.

const ROW = "menu";

const stored = z.object({
  order: z.array(z.string()),
  hidden: z.array(z.string()),
  links: z.array(
    z.object({ id: z.string(), name: z.string(), url: z.string() }),
  ),
});

/** The stored row, or no changes when there's none (or it can't be read). */
function parse(value: string | undefined): MenuSettings {
  try {
    return value ? stored.parse(JSON.parse(value)) : NO_MENU_SETTINGS;
  } catch {
    return NO_MENU_SETTINGS;
  }
}

/** The chapter's menu settings, or none changed yet. */
export async function getMenuSettings(db: Database): Promise<MenuSettings> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, ROW));
  return parse(row?.value);
}

/**
 * Reads the menu settings and locks them until the transaction ends, so two
 * officers changing the menu at once don't undo each other's change.
 */
export async function lockMenuSettings(tx: Database): Promise<MenuSettings> {
  await tx
    .insert(chapterSettings)
    .values({ name: ROW, value: JSON.stringify(NO_MENU_SETTINGS) })
    .onConflictDoNothing();
  const [row] = await tx
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, ROW))
    .for("update");
  return parse(row?.value);
}

export async function saveMenuSettings(
  tx: Database,
  settings: MenuSettings,
): Promise<void> {
  await tx
    .update(chapterSettings)
    .set({ value: JSON.stringify(settings) })
    .where(eq(chapterSettings.name, ROW));
}
