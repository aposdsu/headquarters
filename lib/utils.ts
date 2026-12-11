import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names, later Tailwind classes winning (shadcn/ui's helper). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Rejects after 15 seconds, so a request a person waits on ends in the
 * failed state (engineering-principles.md › Failure in the UI).
 */
export function within15s<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Timed out.")), 15_000);
  });
  return Promise.race([request, late]).finally(() => clearTimeout(timer));
}

/** Whether an action succeeded within 15 seconds; a timeout or a dropped request is a failure. */
export function saved(action: Promise<{ ok: boolean }>): Promise<boolean> {
  return within15s(action).then(
    (result) => result.ok,
    () => false,
  );
}
