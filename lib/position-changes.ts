/**
 * The error key when a new position has a disabled one's name. Its message is
 * that position's id, for the form to offer enabling it.
 */
export const DISABLED_POSITION = "disabledPosition";

/**
 * The error key for a position someone else changed since the page opened. Its
 * messages are the ids of whoever holds it now, for the page to name.
 */
export const changedPositionKey = (positionId: string) =>
  `changed.${positionId}`;
