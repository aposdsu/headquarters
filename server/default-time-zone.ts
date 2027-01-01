import type { Database } from "./db/index.ts";
import { chapterSettings } from "./db/schema.ts";

/** Whether the browser's zone name is one this server can show times in. */
function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * A new copy shows times in UTC until the chapter's time zone is saved. The
 * first system admin to finish signing in sets it to their browser's zone,
 * once: a zone that's been saved, by anyone, is never replaced. Returns
 * whether it was set.
 */
export async function setDefaultTimeZone(
  db: Database,
  zone: unknown,
): Promise<boolean> {
  if (typeof zone !== "string" || zone.length > 64 || !isTimeZone(zone)) {
    return false;
  }
  const saved = await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: zone })
    .onConflictDoNothing()
    .returning({ name: chapterSettings.name });
  return saved.length > 0;
}
