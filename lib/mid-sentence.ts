/**
 * A chapter's own name for something, for the middle of a sentence: "Alumni"
 * reads "alumni". One with capitals of its own ("DSPs") stays as it is.
 */
export const midSentence = (name: string) =>
  /\p{L}\p{Lu}/u.test(name) ? name : name.toLocaleLowerCase();
