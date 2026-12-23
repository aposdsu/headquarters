import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { chapterSettings } from "./db/schema.ts";

// PostHog keeps a set number of errors a month and throws the rest away, so
// from then on a fault in HQ reaches nobody. HQ notes when that last happened,
// and the System page says so.

const ROW = "errorsRefusedAt";

/** Notes that PostHog has just thrown an error away. */
export async function noteErrorsRefused(db: Database): Promise<void> {
  await db
    .insert(chapterSettings)
    .values({ name: ROW, value: now().toISOString() })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: sql`excluded.value` },
    });
}

/** When PostHog last threw an error away, or null if it never has. */
export async function errorsRefusedAt(db: Database): Promise<Date | null> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, ROW));
  return row ? new Date(z.iso.datetime().parse(row.value)) : null;
}
