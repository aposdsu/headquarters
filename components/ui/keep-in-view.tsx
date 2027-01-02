"use client";

import { useVisualViewportRoom } from "@/lib/use-visual-viewport-room";

/**
 * Rendered inside an open sheet, so the page follows a phone's keyboard only
 * while one is showing (see lib/visual-viewport-room.ts).
 */
export function KeepInView() {
  useVisualViewportRoom();
  return null;
}
