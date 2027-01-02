import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names, later Tailwind classes winning (shadcn/ui's helper). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// These moved to their own files; importers of the old path still work.
export { couldnt, failedText, noAnswer, saved } from "./failed-words.ts";
export { within15s } from "./within-15s.ts";
