import { z } from "zod";

// What the Add guests dialog and the sign-up list share about guests.

/** A guest's answer in the words the sign-up list uses. */
export const ANSWER_WORDS = {
  yes: "Going",
  maybe: "Maybe",
  "needs-action": "Hasn't answered",
  no: "Not going · doesn't take a spot",
} as const;

/**
 * The addresses in typed or pasted text, split on commas, semicolons, spaces
 * and new lines, with nothing between them left in.
 */
export function splitAddresses(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

/** Whether the text is one email address. */
export function isEmailAddress(text: string): boolean {
  return z.email().safeParse(text).success;
}

/** The two letters on a guest's avatar: the first of their first two words. */
export function guestInitials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "");
  return letters.join("") || "?";
}

/**
 * A guest added by email alone is named by the address, which only the people
 * who run the event see; everyone else sees "Guest".
 */
export function guestNameShown(
  guest: { name: string; email: string | null },
  seesEmails: boolean,
): string {
  const byEmailOnly =
    guest.email !== null && guest.name.toLowerCase() === guest.email;
  return byEmailOnly && !seesEmails ? "Guest" : guest.name;
}

const FRESH_MS = 10 * 60 * 1000;

/** Whether guests' answers were read from Google in the last 10 minutes. */
export function guestAnswersAreFresh(readAt: Date | null, at: Date): boolean {
  return readAt !== null && at.getTime() - readAt.getTime() < FRESH_MS;
}
