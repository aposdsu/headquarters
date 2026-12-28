import { z } from "zod";

// The display choices a table remembers for each person, whoever keeps them
// (members' preferences, or system admins').

/** Rows per page for a list that grows every year: no "All". */
export const LONG_LIST_PAGE_SIZES = [50, 100, 250, 500] as const;
export type LongListPageSize = (typeof LONG_LIST_PAGE_SIZES)[number];

export const rowsPerPage = z.union(
  LONG_LIST_PAGE_SIZES.map((n) => z.literal(n)) as [
    z.ZodLiteral<50>,
    z.ZodLiteral<100>,
    z.ZodLiteral<250>,
    z.ZodLiteral<500>,
  ],
);

/**
 * A log table's View: its row height, what it groups by, and the columns it
 * shows, each named once and in the table's own order.
 */
export function logView<C extends string, G extends string>(
  columns: readonly [C, ...C[]],
  groups: readonly [G, ...G[]],
) {
  return z.object({
    rowHeight: z.enum(["compact", "comfortable"]),
    group: z.enum(groups),
    columns: z
      .array(z.enum(columns))
      .max(columns.length)
      .transform((chosen) => columns.filter((c) => chosen.includes(c))),
  });
}
