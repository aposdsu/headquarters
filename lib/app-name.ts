// The app's name, typed whole in settings, and the letter mark drawn from it.

/** The longest name that fits the menu. */
export const APP_NAME_MAX = 24;

export const APP_NAME_ERRORS = {
  empty: "Enter the app's name.",
  long: "Keep the name to 24 characters or fewer, so it fits the menu.",
} as const;

/** What's wrong with a typed app name, or null when it can be saved. */
export function appNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return APP_NAME_ERRORS.empty;
  if (trimmed.length > APP_NAME_MAX) return APP_NAME_ERRORS.long;
  return null;
}

/**
 * The letter mark's character: the name's first, uppercased, whatever it is
 * (a digit or a symbol shows as itself). A name can't be saved empty; while
 * one is being typed, the mark shows "A".
 */
export function markLetter(name: string): string {
  const [first] = Array.from(name.trim());
  return (first ?? "A").toUpperCase();
}
