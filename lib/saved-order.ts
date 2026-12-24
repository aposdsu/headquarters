export const sameOrder = (a: string[], b: string[]) => a.join() === b.join();

/**
 * The saves the page hasn't shown yet, with this one. Not when it repeats the
 * last, or the order the page already shows: the page would never show it as
 * another, and much later it would match someone else's save.
 */
export const withSent = (sent: string[][], from: string[], order: string[]) =>
  sameOrder(sent.at(-1) ?? from, order) ? sent : [...sent, order];

/**
 * What an order being picked becomes when the page shows another saved one.
 * The list can be changed again while a save is on its way, and saved again
 * before the page shows the first, so `sent` holds each save the page hasn't
 * shown yet, oldest first. `listed` leaves out anything deleted since.
 * `behind`, when it's there, is whether someone else saved another order under
 * what's picked.
 */
export function whenSavedOrderChanges({
  saved,
  from,
  picked,
  sent,
  listed,
}: {
  saved: string[];
  /** The saved order it was picked from. */
  from: string[];
  picked: string[];
  sent: string[][];
  listed: (order: string[]) => string[];
}): {
  picked: string[];
  sent: string[][];
  behind?: boolean;
} {
  const own = sent.findIndex((order) => sameOrder(listed(order), saved));
  // Their own save: what's picked now stays.
  if (own >= 0) {
    return { picked, sent: sent.slice(own + 1), behind: false };
  }
  if (sameOrder(picked, from)) return { picked: saved, sent };
  // It only lost something that was deleted.
  if (sameOrder(listed(from), saved)) return { picked, sent };
  return {
    picked,
    sent,
    behind: !sameOrder(listed(picked), saved),
  };
}
