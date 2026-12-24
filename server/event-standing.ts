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
  /** They're in line, and could sign up now without waiting. */
  roomNow: boolean;
  /** It has a waiting list that people can still join. */
  hasWaitlist: boolean;
};

/**
 * Whether the member could sign up right now. The waiting list can pass
 * someone over while they can't see the event, so they can still be in line
 * for one with room.
 */
export function canSignUpNow(
  access: Access,
  event: Parameters<typeof mayJoinEvent>[1] &
    Parameters<typeof signUpWindow>[0] &
    Parameters<typeof isFull>[0],
  at: Date,
): boolean {
  return (
    signUpWindow(event, at).state === "open" &&
    !isFull(event) &&
    mayJoinEvent(access, event)
  );
}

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
  const waiting = waitlist && waitingOn(event, waitlist, access.memberId, at);
  return {
    cancelled: event.cancelled,
    over: at >= event.ends,
    mayJoin: mayJoinEvent(access, event),
    signedUp: event.signedUpIds.includes(access.memberId),
    window: signUpWindow(event, at),
    full: isFull(event),
    waiting,
    roomNow: waiting?.kind === "waiting" && canSignUpNow(access, event, at),
    hasWaitlist:
      waitlist !== null &&
      !event.cancelled &&
      !event.closedAt &&
      at < waitlistClosesAt(event),
  };
}

export type FirstStanding =
  | { is: "cancelled" | "over" | "signed-up" | "locked" }
  /** `inLine` is there when they keep a place on the waiting list. */
  | { is: "not-for-you"; inLine?: true }
  | { is: "not-open"; opensAt: Date }
  | { is: "held" }
  /** `room` is there when they could sign up now, and `opensAt` before anyone can. */
  | { is: "waiting"; place: number; room?: true; opensAt?: Date }
  | { is: "full"; hasWaitlist: boolean }
  | { is: "can-sign-up" };

/**
 * The one thing to say where there's room for one: the first that's true. Where
 * they stand comes before when sign-ups open, since an organiser can add them
 * early, and a spot held for them runs out whether or not sign-ups are open,
 * or who can sign up has been narrowed since.
 */
export function firstStanding(standing: MemberStanding): FirstStanding {
  const { window, waiting } = standing;
  if (standing.cancelled) return { is: "cancelled" };
  if (standing.over) return { is: "over" };
  if (standing.signedUp) return { is: "signed-up" };
  if (waiting?.kind === "held") return { is: "held" };
  if (!standing.mayJoin)
    return { is: "not-for-you", inLine: waiting ? true : undefined };
  const opensAt = window.state === "not-open" ? window.opensAt : undefined;
  if (waiting) {
    const room = standing.roomNow || undefined;
    return { is: "waiting", place: waiting.place, room, opensAt };
  }
  if (opensAt) return { is: "not-open", opensAt };
  if (window.state === "locked") return { is: "locked" };
  if (standing.full) return { is: "full", hasWaitlist: standing.hasWaitlist };
  return { is: "can-sign-up" };
}
