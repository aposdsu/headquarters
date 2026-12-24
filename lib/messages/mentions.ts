import { LIMITS, type MessageView } from "./shapes.ts";

type Mention = MessageView["mentions"][number];

/**
 * The mentions a message keeps, of those it was sent with: each at an "@" of
 * its own in the text and of someone who may be mentioned there, the first 10
 * at most. The rest are only words.
 */
export function mentionsKept<M extends Mention>(
  text: string,
  asked: readonly M[],
  isThere: (memberId: string) => boolean,
): M[] {
  const kept: M[] = [];
  let end = 0;
  for (const one of asked.toSorted((a, b) => a.start - b.start)) {
    if (kept.length === LIMITS.mentions) break;
    const { memberId, start, length } = one;
    const fits = start >= end && length > 1 && start + length <= text.length;
    if (!fits || text[start] !== "@" || !isThere(memberId)) continue;
    kept.push(one);
    end = start + length;
  }
  return kept;
}
