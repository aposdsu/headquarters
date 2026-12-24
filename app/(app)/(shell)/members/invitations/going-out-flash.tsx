import { Flash } from "@/components/ui/flash";
import type { EmailState } from "@/server/email/state";

const MANY: Record<EmailState, string> = {
  works:
    "HQ sends them by itself, a few at a time. You don't need to do anything, or resend any.",
  paused:
    "Gmail isn't taking more email from HQ for now. HQ sends the rest by itself, within a day or so. You don't need to do anything, or resend any.",
  stopped:
    "HQ can't send email right now. They go out by themselves once an admin fixes it. You don't need to resend any.",
};
const ONE: Record<EmailState, string> = {
  works: "HQ sends it by itself. You don't need to do anything, or resend it.",
  paused:
    "Gmail isn't taking more email from HQ for now. HQ sends the invitation by itself, within a day or so. You don't need to do anything, or resend it.",
  stopped:
    "HQ can't send email right now. The invitation goes out by itself once an admin fixes it. You don't need to resend it.",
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
