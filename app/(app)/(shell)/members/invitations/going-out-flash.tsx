import { Flash } from "@/components/ui/flash";
import type { EmailState } from "@/server/email/state";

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
  const [first, second] = stopped
    ? one
      ? [
          "1 invitation hasn't gone out yet.",
          "HQ can't send email right now. It goes out by itself once an admin fixes it. You don't need to resend it.",
        ]
      : [
          `${due} invitations haven't gone out yet.`,
          "HQ can't send email right now. They go out by themselves once an admin fixes it. You don't need to resend any.",
        ]
    : one
      ? [
          "1 invitation is still going out.",
          "HQ sends it by itself. You don't need to do anything, or resend it.",
        ]
      : [
          `${due} invitations are still going out.`,
          email === "paused"
            ? "Gmail isn't taking more email from HQ for now. HQ sends the rest by itself, within a day or so. You don't need to do anything, or resend any."
            : "HQ sends them by itself, a few at a time. You don't need to do anything, or resend any.",
        ];
  return (
    <Flash variant={stopped ? "attention" : "info"} className="mb-4">
      <p>{first}</p>
      <p>{second}</p>
    </Flash>
  );
}
