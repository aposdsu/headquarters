import { eq } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";

/**
 * Whether an email waited so long to go out that the link or code in it, which
 * works for `minutes` from when it was asked for, has stopped working.
 */
export async function isTooLate(
  db: Database,
  key: string,
  minutes: number,
): Promise<boolean> {
  const [row] = await db
    .select({ createdAt: outbox.createdAt })
    .from(outbox)
    .where(eq(outbox.key, key));
  return (
    row !== undefined &&
    now().getTime() >= row.createdAt.getTime() + minutes * 60_000
  );
}
