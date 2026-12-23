const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";

/** The first address of one of this site's own events in a text. */
export function eventIn(
  text: string,
  /** This site's own, such as "https://app.example.org". */
  origin: string,
): { id: string; address: string } | null {
  const host = new URL(origin).host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(
    // A word of its own, so never a piece of another site's address, and not a
    // page under the event's.
    `(?<=^|[\\s(<\\["'“‘])(?:https?://)?${host}/events/(${ID})/?` +
      `(?:[?#]\\S*[^\\s.,!?;:)>\\]'"’”])?(?=[\\s.,!?;:)>\\]'"’”]|$)`,
    "i",
  ).exec(text);
  return found && { id: found[1]!.toLowerCase(), address: found[0] };
}
