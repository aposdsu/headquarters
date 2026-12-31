import type { EmailState } from "@/server/email/state";

// What the app says after sending invitations, and what an import or an update
// says about the ones it holds back.

/** After sending one person's: `sent`, or when it goes out by itself later. */
export function sentOrWaits(
  { name }: { name: string },
  email: EmailState,
  sent: string,
) {
  if (email === "works") return sent;
  return `${name}'s invitation goes out by itself, once ${
    email === "paused"
      ? "Gmail takes more email"
      : "the app can send email again"
  }.`;
}

const NOT_INVITED = "Send their invitations from Membership › Invitations.";

/** The import's last step: who is waiting to be invited, or null when nobody. */
export function importedNotInvited(count: number) {
  return count === 0 ? null : `They aren't invited yet. ${NOT_INVITED}`;
}

const PAUSED = "Gmail's sending limit is reached";

/** What an update did about email: the held invitations, and its links to a new sign-in email. */
export function updateSent(
  {
    held,
    linked,
    email,
  }: {
    /** How many members now wait to be invited. */
    held: number;
    /** The names of the people who get a link. */
    linked: string[];
    email: EmailState;
  },
): string {
  const [name] = linked;
  const first = name?.split(" ")[0];
  const one = linked.length === 1;
  const wait = linked.length > 0 && email !== "works";
  return [
    held > 0 &&
      `People who got a first email aren't invited yet. ${NOT_INVITED}`,
    wait &&
      (email === "stopped"
        ? `The app can't send email right now, so ${one ? `the link to ${first} waits` : "the links wait"} until an admin fixes it.`
        : `${PAUSED}, so ${one ? `the link to ${first}` : "the links"} may take a day or so.`),
    one &&
      `${name}'s sign-in email changes once ${first} opens ${wait ? "it" : "the link"}.`,
    linked.length > 1 &&
      `${linked.length} sign-in emails change once those members open their links.`,
  ]
    .filter(Boolean)
    .join(" ");
}
