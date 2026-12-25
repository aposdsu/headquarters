import { ENDS, STARTS } from "@/lib/messages/addresses";

// No "i" on the pattern: with "u" it also takes letters that only look like a to z.
const HEX = "[0-9A-Fa-f]";
const ID = `${HEX}{8}(?:-${HEX}{4}){3}-${HEX}{12}`;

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
    `${STARTS}(?:[Hh]ttps?://)?${host}/events/(${ID})/?` +
      `(?:[?#]\\S*[^\\s.,!?;:)>\\]'"’”])?${ENDS}`,
    "u",
  ).exec(text);
  return found && { id: found[1]!.toLowerCase(), address: found[0] };
}
