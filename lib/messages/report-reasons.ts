/** What can be wrong with a message or a group, in the order it's asked. */
export const REASONS = {
  harassment: "Harassment or bullying",
  unsafe: "Someone may be unsafe",
  spam: "Spam or a scam",
  other: "Something else",
} as const;

export type Reason = keyof typeof REASONS;

/** The longest note that goes with a report, or says what was done about one. */
export const NOTE_LENGTH = 1_000;
