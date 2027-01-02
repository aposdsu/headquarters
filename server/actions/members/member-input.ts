import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { members } from "../../db/schema.ts";
import { can } from "../../permissions/check.ts";

/** Text a member may leave empty: "" and null both clear it. */
export const optionalText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, tooLong)
    .nullable()
    .transform((v) => v || null);

export const PRONOUNS_TOO_LONG =
  "Keep your pronouns to 40 characters or fewer.";

/**
 * A member whose details can change. Deleting an account empties them, so a
 * page left open since can't put any back.
 */
export const notDeleted = (memberId: string) =>
  and(eq(members.id, memberId), isNull(members.deletedAt));
