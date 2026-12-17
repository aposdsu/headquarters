import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { SEEDED } from "./shell-helpers";

// Helpers for the specs that make events with chosen audiences. Every call
// makes its own requirement, so parallel tests never share anything.

type Audience = {
  accountTypeIds?: string[];
  groupIds?: string[];
  positionIds?: string[];
};

export async function execMemberId() {
  const [exec] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  return exec!.id;
}

/** An event the seeded executive board member makes, far from today unless `starts` says otherwise. */
export async function makeAudienceEvent(input: {
  title: string;
  starts?: string;
  ends?: string;
  calendarId?: string;
  whoCanSee?: "everyone" | Audience;
  whoCanSignUp?: "everyone-who-can-see" | Audience;
}) {
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${randomUUID().slice(0, 6)}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    ...input,
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}
