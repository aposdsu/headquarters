"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { cancelNewEmail, resendNewEmail } from "./actions";

// Above Account's first box: the waiting change to the sign-in email, with
// "Send it again" and "Cancel the change", or a link that had expired.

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
    action: (input: { memberId: string }) => Promise<{ ok: boolean }>,
    done: string,
  ): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(action({ memberId }));
      if (!result.ok) throw new Error("refused");
      toast.success(done);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't do that. Try again.");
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
              onClick={() => run(resendNewEmail, "Link sent.")}
              className="text-link hover:underline disabled:opacity-50"
            >
              Send it again
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(cancelNewEmail, "Change cancelled.")}
              className="text-link hover:underline disabled:opacity-50"
            >
              Cancel the change
            </button>
          </p>
        </Flash>
      )}
    </>
  );
}
