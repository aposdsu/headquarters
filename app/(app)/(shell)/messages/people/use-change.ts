"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { Changed } from "../service";

export const DIDNT_SAVE = "Couldn't save your change. Try again.";

/** Saves one change to a group at a time, and says so when it doesn't work. */
export function useChange() {
  const [saving, setSaving] = useState(false);
  /** Answers whether it was saved. */
  async function save(
    change: () => Promise<Changed | undefined> | undefined,
    failed = DIDNT_SAVE,
  ): Promise<boolean> {
    if (saving) return false;
    setSaving(true);
    const answer = await change()?.catch(() => null);
    setSaving(false);
    if (answer?.ok) return true;
    toast.error(answer?.words ?? failed);
    return false;
  }
  return { save, saving };
}
