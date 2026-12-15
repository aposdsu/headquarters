import { desc, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { terms } from "./db/schema.ts";

/** Every term, newest first (the Terms list). */
export const listTerms = (db: Database) =>
  db.select().from(terms).orderBy(desc(terms.startsOn));

export async function getTerm(db: Database, id: string) {
  const [term] = await db.select().from(terms).where(eq(terms.id, id));
  return term;
}
