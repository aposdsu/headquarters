// Counts that several screens say the same way.

/** "1 file", "2 files", "2 people": a count with its noun, the noun plural unless it is one. */
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** "14 of 20 spots": how many of an event's spots are taken. */
export const spotsOf = (taken: number, limit: number) =>
  `${taken} of ${plural(limit, "spot")}`;

/** "Covers all 615 members.", for an audience of everyone. */
export const coversEveryone = (members: number) =>
  members === 1
    ? "Covers 1 member."
    : `Covers all ${members.toLocaleString()} members.`;
