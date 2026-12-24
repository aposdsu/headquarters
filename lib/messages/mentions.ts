import { LIMITS, type MessageView } from "./shapes.ts";

type Mention = MessageView["mentions"][number];

/** The words a mention has in a text, without its "@". */
export const wordsOf = (text: string, { start, length }: Mention) =>
  text.slice(start + 1, start + length);

/**
 * The mentions a message keeps, of those it was sent with: each at an "@" of
 * its own in the text, with words after it that fit whom it's of, the first 10
 * at most. The rest are only words.
 */
export function mentionsKept<M extends Mention>(
  text: string,
  asked: readonly M[],
  /** Whether these words, without the "@", can name them there. */
  fits: (memberId: string, words: string) => boolean,
): M[] {
  const kept: M[] = [];
  let end = 0;
  for (const one of asked.toSorted((a, b) => a.start - b.start)) {
    if (kept.length === LIMITS.mentions) break;
    const { memberId, start, length } = one;
    const inside = start >= end && length > 1 && start + length <= text.length;
    if (!inside || text[start] !== "@") continue;
    if (!fits(memberId, wordsOf(text, one))) continue;
    kept.push(one);
    end = start + length;
  }
  return kept;
}
