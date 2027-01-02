// Helpers for specs that need someone who can suggest events. Who can suggest
// is chosen per calendar (calendar_suggesters) and only while the chapter
// setting suggestingEvents is on, so a suggester here is a member who holds a
// position that every calendar that isn't subscribed lists as a suggester.
// Each call makes its own position, so parallel tests never share anything.
// The setting is only ever turned on here, never off. Not a test file.
import { isNull } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  calendarSuggesters,
  calendars,
  chapterSettings,
  positionHolders,
  positions,
} from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { makeMember, THIS_TERM, tag } from "./roster-helpers";

/** Turns suggesting on for the chapter. */
export async function turnSuggestingOn() {
  await getDb()
    .insert(chapterSettings)
    .values({ name: "suggestingEvents", value: "true" })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: "true" },
    });
}

/**
 * Lets an existing member suggest events on every calendar that isn't
 * subscribed (or only on `calendarIds`), and turns suggesting on.
 */
export async function letMemberSuggest(
  memberId: string,
  calendarIds?: string[],
) {
  const db = getDb();
  const [position] = await db
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name: `Suggester ${tag()}` })
    .returning({ id: positions.id });
  await db
    .insert(positionHolders)
    .values({ positionId: position!.id, memberId, termId: THIS_TERM });
  const ids =
    calendarIds ??
    (
      await db
        .select({ id: calendars.id })
        .from(calendars)
        .where(isNull(calendars.subscribedGoogleId))
    ).map((c) => c.id);
  if (ids.length)
    await db
      .insert(calendarSuggesters)
      .values(
        ids.map((calendarId) => ({ calendarId, positionId: position!.id })),
      );
  await turnSuggestingOn();
}

/** A member with a sign-in who can suggest events. */
export async function makeSuggester(lastName: string) {
  const member = await makeMember({ lastName, signIn: true });
  await letMemberSuggest(member.id);
  return member;
}
