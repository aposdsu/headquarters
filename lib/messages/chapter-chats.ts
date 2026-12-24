import { LIMITS } from "./shapes.ts";

// Why a chapter chat can't be for the people chosen, in the same words in the
// form and in HQ's own answer.

/** Why this many can't be in a chat, or null. `cant` of them can't use Messages yet. */
export function tooManySays(size: number, cant: number): string | null {
  if (size <= LIMITS.people) return null;
  const counting =
    cant > 0 ? `, counting ${cant} who can't use Messages yet` : "";
  return `A chat can have ${LIMITS.people} people. This is ${size}${counting}.`;
}

export const NOBODY_CAN = "None of these people can use Messages yet.";
