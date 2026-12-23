import { z } from "zod";
import { guestAnswersAreFresh } from "../../lib/guests.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { canSeeEvent, getEvent } from "../events.ts";
import type { GoogleDeps } from "../google/client.ts";
import {
  answersAudit,
  askGoogle,
  PAGE_WAIT,
  REFRESH_ACTION,
  saveAnswers,
  type AnswersRead,
} from "../guest-answers.ts";
import { logError } from "../log.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  defineRead,
  NotFound,
  type ActionResult,
  type Actor,
} from "./define.ts";

// Reading guests' answers from Google for someone who opened the event.

const FEATURE = "guests";

type Refreshed = {
  /**
   * "fresh": read a moment ago, so Google wasn't asked. "none": nothing to
   * read. "failed": Google is down or slow, and the last answers stand.
   */
  status: "read" | "fresh" | "none" | "failed";
  changed: boolean;
};

const findEvent = defineRead({
  input: z.object({ eventId: z.uuid() }),
  // Whoever sees the event; checked against it in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const event = await getEvent(db, input.eventId);
    const access = await loadAccess(db, actor.memberId);
    if (!event || !canSeeEvent(access, event)) throw new NotFound("That event");
    return event;
  },
});

/** Only for an event `findEvent` has just let the member see. */
const save = defineAction({
  name: REFRESH_ACTION,
  input: z.object({ eventId: z.uuid(), read: z.custom<AnswersRead>() }),
  permission: "any-member",
  feature: FEATURE,
  run: ({ tx, input }) => saveAnswers(tx, input.eventId, input.read),
  audit: (_input, saved) => (saved.changed ? answersAudit(saved) : null),
});

export async function refreshGuestAnswers(
  db: Database,
  actor: Actor | null,
  input: unknown,
  deps: GoogleDeps = {},
): Promise<ActionResult<Refreshed>> {
  const found = await findEvent(db, actor, input);
  if (!found.ok) return found;
  const done = (
    status: Refreshed["status"],
    changed = false,
  ): ActionResult<Refreshed> => ({ ok: true, data: { status, changed } });
  const { id: eventId, guestAnswersReadAt } = found.data;
  if (guestAnswersAreFresh(guestAnswersReadAt, now())) return done("fresh");

  // Google is asked before the transaction opens, never inside it.
  let read: AnswersRead | null;
  try {
    read = await askGoogle(db, eventId, { ...deps, ...PAGE_WAIT });
  } catch (error) {
    logError("Couldn't read guests' answers from Google", error);
    return done("failed");
  }
  if (!read) return done("none");
  const saved = await save(db, actor, { eventId, read });
  return saved.ok ? done("read", saved.data.changed) : saved;
}
