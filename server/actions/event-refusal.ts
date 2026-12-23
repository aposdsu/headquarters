import type { Access } from "../permissions/check.ts";
import { canSeeEvent, type EventDetail } from "../events.ts";
import { Forbidden, NotFound } from "./define.ts";

/**
 * Why someone may not do something with an event. To someone who can't see it,
 * the answer is the one for an event that doesn't exist.
 */
export const eventRefusal = (access: Access, event: EventDetail | null) =>
  event && canSeeEvent(access, event)
    ? new Forbidden()
    : new NotFound("That event");
