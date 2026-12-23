import { plural } from "./family-tree.ts";

// Counts that several screens say the same way.

/** "14 of 20 spots": how many of an event's spots are taken. */
export const spotsOf = (taken: number, limit: number) =>
  `${taken} of ${plural(limit, "spot")}`;

/** "Covers all 615 members.", for an audience of everyone. */
export const coversEveryone = (members: number) =>
  members === 1
    ? "Covers 1 member."
    : `Covers all ${members.toLocaleString()} members.`;
