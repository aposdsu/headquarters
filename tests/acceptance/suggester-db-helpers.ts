// Helper for the Vitest acceptance tests that need someone who can suggest
// events. Who can suggest is chosen per calendar (calendar_suggesters) and only
// while the chapter setting suggestingEvents is on, so this makes the member
// hold a new position that the given calendars list as a suggester, and turns
// suggesting on. The Playwright specs use suggester-helpers.ts. Not a test file.
import type { Database } from "../../server/db/index.ts";
import * as s from "../../server/db/schema.ts";

export async function letMemberSuggestOn(
  db: Database,
  { memberId, termId }: { memberId: string; termId: string },
  calendarIds: string[],
) {
  const [group] = await db
    .insert(s.groups)
    .values({ name: `Suggesting ${memberId}` })
    .returning({ id: s.groups.id });
  const [position] = await db
    .insert(s.positions)
    .values({ groupId: group!.id, name: `Suggester ${memberId}` })
    .returning({ id: s.positions.id });
  await db
    .insert(s.positionHolders)
    .values({ positionId: position!.id, memberId, termId });
  await db.insert(s.calendarSuggesters).values(
    calendarIds.map((calendarId) => ({
      calendarId,
      positionId: position!.id,
    })),
  );
  await db
    .insert(s.chapterSettings)
    .values({ name: "suggestingEvents", value: "true" })
    .onConflictDoUpdate({
      target: s.chapterSettings.name,
      set: { value: "true" },
    });
}
