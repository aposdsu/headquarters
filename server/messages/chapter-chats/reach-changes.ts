import type { Audience } from "../../../lib/audience.ts";
import { LIMITS, THINGS } from "../../../lib/messages/shapes.ts";
import { chatMembers, chatPermissionAudiences } from "../../db/schema.ts";
import type { ChapterSettings, Thing } from "../../../lib/messages/shapes.ts";
import type { Database } from "../../db/index.ts";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { type Reaching, audienceOf, reachedBy } from "./chat-reach.ts";

// ---- Keeping them in step ----

export type Change = { add: string[]; remove: string[] };

/**
 * Whom to add and take out of a chat. Adding needs an account and Messages, and
 * room: whoever doesn't fit is added once there is some. Taking out needs the
 * chat to no longer reach them, and nothing else, so losing Messages for a
 * while costs nobody their place. `waiting` is how many don't fit, or null when
 * that can't be told, such as while Messages is off for everyone.
 */
export function changeTo(
  reaching: Reaching,
  audience: Audience | "everyone",
  inIt: ReadonlySet<string>,
): Change & { waiting: number | null } {
  // With no term, or for the whole chapter no Alumni status, there's nothing
  // to go by, so everyone stays.
  if (!reaching.reach || (audience === "everyone" && !reaching.everyone))
    return { add: [], remove: [], waiting: null };
  const theirs = reachedBy(reaching, audience);
  const remove = [...inIt].filter((id) => !theirs.has(id));
  const wanted = reaching.canJoin.filter(
    (id) => theirs.has(id) && !inIt.has(id),
  );
  const room = Math.max(0, LIMITS.people - (inIt.size - remove.length));
  return {
    add: wanted.slice(0, room),
    remove,
    waiting: reaching.isOn ? Math.max(0, wanted.length - room) : null,
  };
}

// ---- Whom its settings reach ----

export type SettingRow = typeof chatPermissionAudiences.$inferSelect;

/**
 * Which of a chat's settings reach each of these people, for the ones it's not
 * what's kept for. Nobody's changes while there's no term to go by.
 */
export function reachedChanges(
  reaching: Reaching,
  settings: readonly SettingRow[],
  people: ReadonlyMap<string, readonly Thing[]>,
): Map<string, Thing[]> {
  const changes = new Map<string, Thing[]>();
  if (!reaching.reach) return changes;
  const reaches = THINGS.map((thing) => {
    const rows = settings.filter((r) => r.permission === thing);
    return [thing, reachedBy(reaching, audienceOf(rows))] as const;
  });
  for (const [memberId, was] of people) {
    const things = reaches.flatMap(([thing, them]) =>
      them.has(memberId) ? thing : [],
    );
    if (things.join() !== was.join()) changes.set(memberId, things);
  }
  return changes;
}

/** Keeps those, without telling the service: the caller's next `saveChat` does. */
export async function saveReached(
  tx: Database,
  chatId: string,
  changes: ReadonlyMap<string, Thing[]>,
) {
  for (const same of Map.groupBy(changes, ([, things]) =>
    things.join(),
  ).values())
    await tx
      .update(chatMembers)
      .set({ reachedBy: same[0]![1] })
      .where(
        and(
          eq(chatMembers.chatId, chatId),
          inArray(
            chatMembers.memberId,
            same.map(([memberId]) => memberId),
          ),
          isNull(chatMembers.leftAt),
        ),
      );
}

const WHAT_IT_LETS: Record<Thing, string> = {
  write: "write",
  react: "react and vote",
  add: "add photos, files, events and polls",
  pin: "pin a message",
  remove: "remove other people's messages",
  edit: "edit the name, photo and description",
};

/** One setting's change, for the audit log, with everything chosen by name. */
export const settingSays = (
  thing: Thing,
  allows: ChapterSettings[Thing],
  names: readonly string[],
) => {
  const who = {
    everyone: "everyone in the chat",
    admins: "only group admins",
    // British English leaves out the comma before "and", as HQ does.
    some: new Intl.ListFormat("en-GB").format(["group admins", ...names]),
  }[allows];
  return `Changed who can ${WHAT_IT_LETS[thing]} in a chapter chat: ${who}`;
};
