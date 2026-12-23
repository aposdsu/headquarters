"use client";

import { useState, type ReactNode } from "react";
import { useKeptPage } from "@/components/kept-page";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { useRefusedField } from "@/components/use-refused-field";
import { RELOAD_TO_SEE } from "@/lib/event-changes";
import type { ActionResult } from "@/server/actions/define";

export type Refusal = Extract<ActionResult<unknown>, { ok: false }>;

/**
 * Says at the top of a form why its save was refused, when it's the whole save
 * and not one field. `refuse` answers whether it did: when it didn't, the
 * reason is on a field, or it's a failure and trying again can work. The page
 * needs a `KeptPage` around it, and `keep` called before the save.
 *
 * With `record`, the form edits something that can be deleted, and its
 * `KeptNotice` says so. Without one, what's gone is something the form points
 * at, or the page itself, so all it can say is that it has changed.
 */
export function useRefusedSave({ record = false, className = "mb-4" } = {}): {
  refuse: (result: Refusal) => boolean;
  clear: () => void;
  why: ReactNode;
  /** It says to reload, so `KeptNotice` can't also offer to save over the change. */
  reload: boolean;
} {
  const { refused } = useKeptPage();
  const [why, setWhy] = useState<string | null>(null);
  const focus = useRefusedField();
  const say = (reason: string) => {
    setWhy(reason);
    focus("refused");
    return true;
  };
  return {
    refuse: (result) => {
      setWhy(null);
      if (result.error === "forbidden") return refused(result.error);
      if (result.error === "not-found") {
        return record ? refused(result.error) : say(RELOAD_TO_SEE);
      }
      const reason = refusalOf(result);
      return reason ? say(reason) : false;
    },
    clear: () => setWhy(null),
    reload: why === RELOAD_TO_SEE,
    why: (
      <RefusalFlash id="refused" className={className}>
        {why}
      </RefusalFlash>
    ),
  };
}
