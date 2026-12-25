"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { BackupCodes } from "@/components/codes";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// Your account's steps that end in new backup codes share this one: the
// codes, shown once, and Done once they're saved.

export const ACCOUNT = "/system/settings/account";
export const BOX =
  "flex flex-col gap-4 rounded-md border border-border-default bg-canvas p-4";
export const TOO_MANY = "Too many tries. Try again in a few minutes.";

/** Back to Your account, with what happened. */
export function useBackToAccount() {
  const router = useRouter();
  return (message?: string) => {
    if (message) toast.success(message);
    router.push(ACCOUNT);
    router.refresh();
  };
}

export function SaveNewCodes({ codes }: { codes: string[] }) {
  const back = useBackToAccount();
  const [saved, setSaved] = useState(false);
  return (
    <section aria-labelledby="save-new-codes" className={BOX}>
      <h2 id="save-new-codes" className={cn(TYPE.sectionTitle)}>
        Save your new backup codes
      </h2>
      <p>
        Each code signs you in once if you lose your phone. Your old codes have
        stopped working. Keep these somewhere safe, like a password manager.
      </p>
      <BackupCodes codes={codes} />
      <CheckboxRow checked={saved} onCheckedChange={setSaved}>
        I&apos;ve saved my new backup codes
      </CheckboxRow>
      <div>
        <Button
          variant="primary"
          disabled={!saved}
          onClick={() => back("Done. Your old backup codes no longer work.")}
        >
          Done
        </Button>
      </div>
    </section>
  );
}
