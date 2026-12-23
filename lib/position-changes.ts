/**
 * The error key for a position someone else changed since the page opened. Its
 * messages are the ids of whoever holds it now, for the page to name.
 */
export const changedPositionKey = (positionId: string) =>
  `changed.${positionId}`;
