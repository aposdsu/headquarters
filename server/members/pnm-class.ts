// A PNM class is a term's name ("Fall 2025"). One imported from APOonline is
// kept as written, so it can name a term HQ doesn't have.

// Roughly when each season's term starts, to place a class with no term.
const SEASONS = { spring: "01", summer: "06", fall: "08", winter: "12" };

/**
 * The date to order a class by: its term's start, or the season and year it
 * names. Null when it names neither.
 */
export function classStart(
  name: string,
  termStarts: Map<string, string>,
): string | null {
  const known = termStarts.get(name);
  if (known) return known;
  const named = /^(spring|summer|fall|winter)\s+(\d{4})$/i.exec(name.trim());
  if (!named) return null;
  const month = SEASONS[named[1].toLowerCase() as keyof typeof SEASONS];
  return `${named[2]}-${month}-01`;
}
