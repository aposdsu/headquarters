// How words are looked for in messages. The service finds with this and the
// screens mark with it, so what's marked is what was found.

import type { MessageView } from "./contract.ts";

/** Both kinds of small sigma are one letter; which is written depends on its place. */
const small = (text: string) => text.toLowerCase().replaceAll("ς", "σ");

/**
 * A text with its capitals ignored, and an accent the same however it was
 * typed: as one letter, or as a letter and an accent after it.
 */
export const folded = (text: string): string => small(text.normalize("NFC"));

/** Whether these words have what's sought in them. */
export const isIn = (words: string, sought: string): boolean =>
  folded(words).includes(sought);

/** What someone looks for: as typed, without the spaces around it. */
export const soughtIn = (typed: string): string => folded(typed.trim());

/** All the words in a message that can be found: its own, a poll's options, its files' names. */
export const wordsIn = ({
  text,
  poll,
  files,
}: Pick<MessageView, "text" | "poll" | "files">): string[] => [
  text,
  ...(poll?.options.map((option) => option.text) ?? []),
  ...files.map((file) => file.name),
];

/** Whether someone may find this message by these words. */
export const isFound = (message: MessageView, sought: string): boolean =>
  message.gone === null &&
  !message.hidden &&
  wordsIn(message).some((words) => isIn(words, sought));

export type Marked = { text: string; found: boolean };

/** A text cut where the sought words begin and end, in its own capitals. */
export function marked(text: string, sought: string): Marked[] {
  const letters = [...text.normalize("NFC")];
  // A capital can have a longer small form, so each place is looked up.
  const from = letters.flatMap((letter, i) =>
    Array.from({ length: small(letter).length }, () => i),
  );
  const all = letters.map(small).join("");
  const pieces: Marked[] = [];
  const add = (start: number, end: number, found: boolean) => {
    if (end > start)
      pieces.push({ text: letters.slice(start, end).join(""), found });
  };
  let done = 0;
  for (
    let at = sought ? all.indexOf(sought) : -1;
    at >= 0;
    at = all.indexOf(sought, at + sought.length)
  ) {
    const start = Math.max(done, from[at]!);
    const end = from[at + sought.length - 1]! + 1;
    add(done, start, false);
    add(start, end, true);
    done = Math.max(done, end);
  }
  add(done, letters.length, false);
  return pieces;
}

/** This much of a text shows before the first of the found words. */
const BEFORE = 24;

/** The same for one line, which starts near the words when they're far in. */
export function excerpt(text: string, sought: string): Marked[] {
  const pieces = marked(text, sought);
  const [first] = pieces;
  if (!first || first.found || pieces.length === 1) return pieces;
  const letters = [...first.text];
  if (letters.length <= 2 * BEFORE) return pieces;
  // From the start of a word, unless it's one long one.
  const near = letters.slice(-BEFORE).join("");
  const start = near.replace(/^\S*\s+/, "") || near;
  return [{ text: `…${start}`, found: false }, ...pieces.slice(1)];
}
