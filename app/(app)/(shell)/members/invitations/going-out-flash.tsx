import { Flash } from "@/components/ui/flash";
import type { EmailState } from "@/server/email/state";

const MANY: Record<EmailState, string> = {
  works: "Sent a few at a time. No action needed.",
  paused:
    "Gmail's sending limit is reached. The rest are sent within a day or so. No action needed.",
  stopped:
    "Email isn't working. An admin needs to fix it. They're sent once it's fixed.",
};
const ONE: Record<EmailState, string> = {
  works: "Not sent yet. It's sent automatically. No action needed.",
  paused:
    "Gmail's sending limit is reached. The invitation is sent within a day or so. No action needed.",
  stopped:
    "Email isn't working. An admin needs to fix it. It's sent once it's fixed.",
};

/** While invitations are due and haven't all gone, so nobody sends them again. */
export function GoingOutFlash({
  due,
  email,
}: {
  /** How many are due and haven't gone. */
  due: number;
  email: EmailState;
}) {
  if (due === 0) return null;
  const one = due === 1;
  const stopped = email === "stopped";
  const invitations = one ? "1 invitation" : `${due} invitations`;
  const first = stopped
    ? `${invitations} ${one ? "hasn't" : "haven't"} gone out yet.`
    : `${invitations} ${one ? "is" : "are"} still going out.`;
  const second = (one ? ONE : MANY)[email];
  return (
    <Flash variant={stopped ? "attention" : "info"} className="mb-4">
      <p>{first}</p>
      <p>{second}</p>
    </Flash>
  );
}
