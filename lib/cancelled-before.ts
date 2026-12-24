/** Dates that were cancelled before this press, by an earlier try or someone else. */
export type CancelledBefore = {
  /** By this officer's own first try, whose answer never came. */
  isOwn: boolean;
  /** Who it was, or null for a former member or when HQ doesn't know. */
  by: string | null;
  dates: number;
  /** The first of them, as "Thu, Mar 18". */
  day: string;
};

/**
 * What to say in place of "Cancelled. Everyone signed up is being told." An
 * error when a message was lost, since that toast stays. `more`: other dates of
 * the series were cancelled just now.
 */
export function cancelledBeforeWords(
  { isOwn, by, dates, day }: CancelledBefore,
  { more, hasMessage }: { more: boolean; hasMessage: boolean },
): { kind: "error" | "info" | "success"; text: string } {
  const which = dates === 1 ? day : `the ${dates} dates from ${day}`;
  const them = dates === 1 ? "it" : "them";
  const kind = hasMessage || isOwn ? "error" : more ? "success" : "info";
  if (isOwn) {
    const first = `Your first try did go through for ${which}`;
    return {
      kind,
      text: hasMessage
        ? `${first}, so people signed up for ${them} didn't get your new message. The dates cancelled just now have it.`
        : `${first}, with the message you had then. The dates cancelled just now have none.`,
    };
  }
  const what = more ? which : "this event";
  const already = by
    ? `${by} had already cancelled ${what}`
    : `${what.charAt(0).toUpperCase()}${what.slice(1)} had already been cancelled`;
  if (!more) {
    return {
      kind,
      text: hasMessage
        ? `${already}, so your message wasn't sent.`
        : `${already}.`,
    };
  }
  return {
    kind,
    text: hasMessage
      ? `${already}, so people signed up for ${them} didn't get your message. The dates cancelled just now have it.`
      : `${already}. The other dates you chose are cancelled now too.`,
  };
}
