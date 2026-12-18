// Helpers for the specs of the tasks HQ adds. Not a test file.
import { getDb } from "../../server/db/index.ts";
import { eventCheckIns, eventSignUps } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { execId, tag } from "./closing-helpers";

/**
 * An event that ended two days ago, with this organiser. One member is on its
 * list, checked in or not: the organiser unless another is given.
 */
export async function pastEvent(
  organiserId: string,
  { memberId = organiserId, checkedIn = false } = {},
) {
  const t = tag();
  const db = getDb();
  const actor = { memberId: await execId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const { timeZone } = await getChapterSettings(db);
  const wall = (hoursAgo: number) =>
    formatChapterTime(
      new Date(Date.now() - hoursAgo * 3_600_000),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const title = `HQ task ${t}`;
  const made = await createEvent(db, actor, {
    title,
    starts: wall(50),
    ends: wall(48),
    organiserId,
    attendCredit: [
      { requirementId: requirement.data.id as string, credit: "1h" },
    ],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id as string;
  await db.insert(eventSignUps).values({ eventId: id, memberId });
  if (checkedIn) {
    await db
      .insert(eventCheckIns)
      .values({ eventId: id, memberId, method: "hand" });
  }
  return { id, title };
}
