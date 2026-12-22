// The seeded current and next terms as the database holds them. The seed moves
// their dates to suit the day it ran, so working them out again from today gives
// other dates once a run passes midnight.
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { terms } from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";

async function read(id: string) {
  const [row] = await getDb()
    .select({ startsOn: terms.startsOn, endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, id));
  if (!row) throw new Error(`The database has no seeded term ${id}.`);
  return row;
}

export const seededTerms = async () => ({
  fall2026: await read(seedTerms.fall2026.id),
  spring2027: await read(seedTerms.spring2027.id),
});
