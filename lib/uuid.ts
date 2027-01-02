import { z } from "zod";

/**
 * Whether the text is a real id, the same check the server's actions make.
 * Text of the right length made of dashes and hex digits isn't enough: the
 * database refuses it.
 */
export function isUuid(text: string): boolean {
  return z.uuid().safeParse(text).success;
}

/**
 * An id's shape for patterns that find one inside a longer string. Use
 * `isUuid` on what it captures when the id is then handed to the database.
 */
export const UUID_SOURCE =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
