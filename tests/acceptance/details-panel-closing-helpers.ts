// Set-up for the closing queue's details panel specs. Not a test file.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { events } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { execMemberId } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import { letMemberSuggest } from "./suggester-helpers";

export const tag = () => randomUUID().slice(0, 6);
const DAY = 24 * 60 * 60_000;

export async function person(lastName: string) {
  const m = await makeMember({ lastName, signIn: true });
  return { id: m.id, email: m.email, lastName };
}

async function service(t: string) {
  const r = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Queue ${t}`, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}

/** An event that ended `endedDaysAgo` days ago, with this organiser. */
export async function endedEvent(input: {
  title: string;
  endedDaysAgo: number;
  organiserId: string;
}) {
  const { timeZone } = await getChapterSettings(getDb());
  const ends = Date.now() - input.endedDaysAgo * DAY;
  const wall = (ms: number) =>
    formatChapterTime(new Date(ms), timeZone, "yyyy-MM-dd'T'HH:mm");
  const made = await createEvent(
    getDb(),
    { memberId: await execMemberId() },
    {
      title: input.title,
      starts: wall(ends - 2 * 60 * 60_000),
      ends: wall(ends),
      locations: [{ text: "Mission Bay" }],
      organiserId: input.organiserId,
      attendCredit: [{ requirementId: await service(tag()), credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, title: input.title };
}

/** Writes the closed state the queue reads. */
export async function closeEventRow(
  eventId: string,
  by: string,
  daysAgo: number,
) {
  await getDb()
    .update(events)
    .set({
      closedAt: new Date(Date.now() - daysAgo * DAY),
      closedByMemberId: by,
      closeApprovedAt: null,
    })
    .where(eq(events.id, eventId));
}

/** A suggestion made through the action, noon to 2 PM three days from now. */
export async function suggestedEvent(memberId: string, title: string) {
  const { timeZone } = await getChapterSettings(getDb());
  const day = formatChapterTime(
    new Date(Date.now() + 3 * DAY),
    timeZone,
    "yyyy-MM-dd",
  );
  const requirementId = await service(tag());
  // The requirement made a calendar, so let them suggest on it too.
  await letMemberSuggest(memberId);
  const made = await createEvent(
    getDb(),
    { memberId },
    {
      title,
      starts: `${day}T12:00`,
      ends: `${day}T14:00`,
      attendCredit: [{ requirementId, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}
