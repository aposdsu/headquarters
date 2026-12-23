"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useKeptPage } from "@/components/kept-page";
import { moveOnWhenGone } from "@/components/ui/return-focus";
import { within15s } from "@/lib/utils";
import { markWorking } from "./actions";

/**
 * Says a member's bouncing address works, from their "…" menu, Change sign-in
 * email or Edit details. There's nothing to confirm: at worst the mark comes
 * back. Answers whether it was saved.
 */
export function useMarkEmailWorking() {
  const [marking, setMarking] = useState(false);
  // Saved apart from the form, so a page kept by a refused save shows it too.
  const { showLatest } = useKeptPage();

  async function markEmailWorking(memberId: string): Promise<boolean> {
    if (marking) return false;
    setMarking(true);
    // The menu item goes with the mark, and with it the menu when it's the only
    // one; so does the link on Edit details.
    moveOnWhenGone();
    try {
      const result = await within15s(markWorking({ memberId }));
      if (!result.ok) throw new Error(result.error);
      showLatest();
      toast.success(
        `HQ emails ${result.data.firstName} again. If one bounces, the mark comes back.`,
      );
      return true;
    } catch {
      toast.error("Couldn't mark the email as working. Try again.");
      return false;
    } finally {
      setMarking(false);
    }
  }

  return { marking, markEmailWorking };
}
