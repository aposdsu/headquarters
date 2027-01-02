// The pattern zod's `z.uuid()` uses, written out so this file, which the
// signed-in shell imports, doesn't pull zod into every page's first load.
const UUID_PATTERN =
  /^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

/**
 * Whether the text is a real id, the same check the server's actions make.
 * Text of the right length made of dashes and hex digits isn't enough: the
 * database refuses it.
 */
export function isUuid(text: string): boolean {
  return UUID_PATTERN.test(text);
}

/**
 * An id's shape for patterns that find one inside a longer string. Use
 * `isUuid` on what it captures when the id is then handed to the database.
 */
export const UUID_SOURCE =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
