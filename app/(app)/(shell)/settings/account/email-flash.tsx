"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { reasonFor } from "@/lib/refusals";
import { cn, within15s, failedText } from "@/lib/utils";
import { cancelNewEmail, resendNewEmail } from "./actions";

// Above Account's first box: the waiting change to the sign-in email, with
// "Send it again" and "Cancel the change", or a link that had expired.

/** A link-styled button, with a 44px tap target on touch screens. */
const LINK =
  "relative text-link before:absolute before:inset-x-0 before:top-1/2 before:min-h-11 before:-translate-y-1/2 hover:underline disabled:opacity-50 lg:before:hidden pointer-coarse:before:block";

export function EmailChangeFlash({
  memberId,
  current,
  waiting,
  cameBack,
}: {
  memberId: string;
  current: string;
  /** The address waiting to be confirmed. */
  waiting: string | null;
  /** Back from a link: it changed the email, or it no longer works. */
  cameBack: "changed" | "expired" | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // "Email changed." once, then the address loses its ?email=changed.
  const toasted = useRef(false);
  useEffect(() => {
    if (cameBack !== "changed" || toasted.current) return;
    toasted.current = true;
    toast.success("Email changed.");
    router.replace("/settings/account");
  }, [cameBack, router]);

  async function run(
    action: (input: {
      memberId: string;
    }) => Promise<{ ok: boolean; fieldErrors?: Record<string, string[]> }>,
    done: string,
    failed: string,
  ): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(action({ memberId }));
      const why = reasonFor(result);
      if (why) toast.error(why);
      else if (!result.ok) throw new Error("refused");
      else toast.success(done);
    } catch (error) {
      toast.error(failedText(error, failed));
    }
    setBusy(false);
  }

  return (
    <>
      {cameBack === "expired" && !waiting && (
        <Flash variant="danger">
          That link has expired. Change your email again to get a new one.
        </Flash>
      )}
      {waiting && (
        <Flash variant="info">
          <p>Confirm your new email address.</p>
          <p className={cn("text-fg-muted", TYPE.small)}>
            We sent a link to {waiting}. Until you open it, you sign in with{" "}
            {current}.
          </p>
          <p className={cn("mt-2 flex gap-4", TYPE.small)}>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(
                  resendNewEmail,
                  "Link sent.",
                  "Couldn't send the link again.",
                )
              }
              className={LINK}
            >
              Send it again
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(
                  cancelNewEmail,
                  "Change cancelled.",
                  "Couldn't cancel the change.",
                )
              }
              className={LINK}
            >
              Cancel the change
            </button>
          </p>
        </Flash>
      )}
    </>
  );
}
