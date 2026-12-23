import type { EventDetail, SignUpWindow } from "./events.ts";
import { isFull, mayJoinEvent, signUpWindow } from "./events.ts";
import type { Access } from "./permissions/check.ts";
import {
  waitingOn,
  waitlistClosesAt,
  type Waiting,
  type WaitlistEntry,
} from "./waitlist.ts";

// Where a member stands on an event: the event's page and its card in a chat
// both say it from here, so they never disagree. It's apart from events.ts
// because the waiting list reads that file.

export type MemberStanding = {
  cancelled: boolean;
  /** It has ended. */
  over: boolean;
  /** They're among the people it's for, whether or not sign-ups are open. */
  mayJoin: boolean;
  signedUp: boolean;
  window: SignUpWindow;
  full: boolean;
  /** Their place in line, or the spot held for them, while the list moves. */
  waiting: Waiting | null;
  /** It has a waiting list that people can still join. */
  hasWaitlist: boolean;
};

export function memberStanding(
  access: Access,
  event: Parameters<typeof mayJoinEvent>[1] &
    Pick<
      EventDetail,
      | "starts"
      | "ends"
      | "signUpsOpenAt"
      | "signUpsLockAt"
      | "closedAt"
      | "attendanceLimit"
      | "spotsTaken"
      | "heldSpots"
    > & { cancelled: boolean },
  /** Everyone waiting for it, or null while waiting lists are switched off. */
  waitlist: WaitlistEntry[] | null,
  at: Date,
): MemberStanding {
  return {
    cancelled: event.cancelled,
    over: at >= event.ends,
    mayJoin: mayJoinEvent(access, event),
    signedUp: event.signedUpIds.includes(access.memberId),
    window: signUpWindow(event, at),
    full: isFull(event),
    waiting: waitlist && waitingOn(event, waitlist, access.memberId, at),
    hasWaitlist:
      waitlist !== null &&
      !event.cancelled &&
      !event.closedAt &&
      at < waitlistClosesAt(event),
  };
}

export type FirstStanding =
  | { is: "cancelled" | "over" | "not-for-you" | "signed-up" | "locked" }
  | { is: "not-open"; opensAt: Date }
  | { is: "held" }
  | { is: "waiting"; place: number }
  | { is: "full"; hasWaitlist: boolean }
  | { is: "can-sign-up" };

/** The one thing to say where there's room for one: the first that's true. */
export function firstStanding(standing: MemberStanding): FirstStanding {
  const { window, waiting } = standing;
  if (standing.cancelled) return { is: "cancelled" };
  if (standing.over) return { is: "over" };
  if (!standing.mayJoin && !standing.signedUp) return { is: "not-for-you" };
  if (window.state === "not-open")
    return { is: "not-open", opensAt: window.opensAt };
  if (standing.signedUp) return { is: "signed-up" };
  if (window.state === "locked") return { is: "locked" };
  if (waiting?.kind === "held") return { is: "held" };
  if (waiting) return { is: "waiting", place: waiting.place };
  if (standing.full) return { is: "full", hasWaitlist: standing.hasWaitlist };
  return { is: "can-sign-up" };
}
