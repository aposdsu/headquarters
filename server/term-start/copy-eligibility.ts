import { termStarts } from "../db/schema.ts";
import { termToCopy } from "../term-source.ts";

export type LeftAlone = NonNullable<
  (typeof termStarts.$inferSelect)["leftAloneBecause"]
>;

/** Why there's no term to copy. */
export type NothingToCopy = Extract<LeftAlone, "first" | "source-deleted">;

type Copied = Awaited<ReturnType<typeof termToCopy>>;

/** Why there's nothing to carry over to a term, or null when there is. */
export function whyAlone(termId: string, from: Copied): LeftAlone | null {
  if (!from) return "first";
  if (from === "deleted") return "source-deleted";
  // It ran already, filled in by hand, and was then moved ahead.
  return from.id === termId ? "began-while-off" : null;
}

export const canCopy = (
  termId: string,
  from: Copied,
): from is Exclude<Copied, "deleted" | undefined> =>
  whyAlone(termId, from) === null;
