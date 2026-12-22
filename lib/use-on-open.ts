"use client";

import { useState } from "react";

/**
 * Runs `fill` each time a dialog opens, so its form starts from the record as
 * it is now. Filling it in on close instead would use the record from before
 * the save, and saving again would put the old values back.
 */
export function useOnOpen(open: boolean, fill: () => void) {
  const [wasOpen, setWasOpen] = useState(open);
  if (open === wasOpen) return;
  setWasOpen(open);
  if (open) fill();
}
