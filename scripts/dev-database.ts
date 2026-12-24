// The dev site's made-up chapter: put there once, then kept current.

import { and, eq, lt } from "drizzle-orm";
import { chapterToday } from "../server/chapter-time.ts";
import type { Database } from "../server/db/index.ts";
import { members, terms } from "../server/db/schema.ts";
import { seed, seedTermsOn } from "../server/db/seed.ts";

/**
 * Fills the dev site's database with the made-up chapter if nobody is in it.
 * Otherwise only moves the made-up terms on, so there's always a current one:
 * nothing people made while trying the site is touched. Says what it did.
 */
export async function fillDevSite(
  db: Database,
  // The made-up chapter is on Pacific time.
  today = chapterToday("America/Los_Angeles"),
): Promise<string> {
  const [anyone] = await db.select({ id: members.id }).from(members).limit(1);
  if (!anyone) {
    await seed(db, { today });
    return "Seeded the made-up chapter.";
  }
  const { fall2026: current, spring2027: next } = seedTermsOn(today);
  return db.transaction(async (tx) => {
    const ends = and(
      eq(terms.id, current.id),
      eq(terms.isCurrent, true),
      lt(terms.endsOn, current.endsOn),
    );
    const [behind] = await tx.select().from(terms).where(ends);
    if (!behind) return "The made-up chapter's term is current.";
    // The next one first: terms may never overlap.
    await tx
      .update(terms)
      .set({ startsOn: next.startsOn, endsOn: next.endsOn })
      .where(and(eq(terms.id, next.id), lt(terms.startsOn, next.startsOn)));
    await tx.update(terms).set({ endsOn: current.endsOn }).where(ends);
    return `Moved the made-up chapter's term on to ${current.endsOn}.`;
  });
}
