"use client";

import { useEffect } from "react";
import { watchVisualViewport } from "./visual-viewport-room";

/**
 * While `enabled`, keeps `--visual-viewport-height`, `--visual-viewport-top`
 * and `--keyboard-inset` on the page true to what a phone's keyboard leaves in
 * sight (see visual-viewport-room.ts). Where nothing changes, they match the
 * full screen, so a box using them with full-screen fallbacks looks as before.
 */
export function useVisualViewportRoom(
  enabled = true,
  options: { resetScroll?: boolean } = {},
) {
  const { resetScroll } = options;
  useEffect(() => {
    if (!enabled) return;
    return watchVisualViewport(window, { resetScroll });
  }, [enabled, resetScroll]);
}
