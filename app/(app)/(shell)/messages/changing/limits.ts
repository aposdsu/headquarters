import type { MessagesEvent } from "@/lib/messages/contract";
import type { MessagesModel } from "../model";
import { clockTime } from "../words";

// What a toast says when a reaction, vote, edit, pin or deletion is refused for
// a limit. Nothing else is said here: any other refusal keeps its usual toast.

/** The designed line for a refused change, or null when it wasn't for a limit. */
export function limitSays(
  answer: MessagesEvent | null,
  timeZone: string,
): string | null {
  if (answer?.type !== "refused") return null;
  if (answer.why === "too-fast")
    return "You're making changes too quickly. Wait a minute and try again.";
  if (answer.why !== "day-limit") return null;
  const more = answer.until
    ? ` You can make more after ${clockTime(answer.until, timeZone)}.`
    : "";
  return `You've reached today's limit for changes.${more}`;
}

/** The toast's words: the limit's line when it was one, else the usual ones. */
export const refusedSays = (
  model: MessagesModel,
  answer: MessagesEvent | null,
  usual: string,
) => limitSays(answer, model.timeZone) ?? usual;
