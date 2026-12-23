import type { ActionResult } from "@/server/actions/define";

const WORDS = {
  "sign-up": {
    refused: "You can't sign up for this event right now.",
    unanswered: "Couldn't sign you up. Check your connection and try again.",
  },
  undo: {
    refused: "Couldn't cancel your sign-up. Try again.",
    unanswered:
      "Couldn't cancel your sign-up. Check your connection and try again.",
  },
};

/**
 * Why signing up from a card, or its Undo, didn't work: HQ's own reason when it
 * gave one. Only a request nobody answered is about the connection.
 */
export function refusalSays(
  what: keyof typeof WORDS,
  answer: Extract<ActionResult<unknown>, { ok: false }> | null,
): string {
  if (!answer) return WORDS[what].unanswered;
  const reason =
    answer.error === "invalid-input" ? answer.fieldErrors[""]?.[0] : null;
  return reason || WORDS[what].refused;
}
