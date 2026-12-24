import type { ReactNode } from "react";
import type { ExternalToast, toast } from "sonner";

// An error raised while a dialog is open shows in it, at the top of its body
// (components/ui/dialog-error.tsx). A toast would come up over the dialog's own
// buttons on a phone, the ones to press again. Whoever raises one still calls
// toast.error: components/ui/toaster.tsx sends it here.

type Id = string | number;

export type RaisedError = {
  id: Id;
  message: ReactNode;
  action?: { label: ReactNode; onClick: () => void };
};

/** Where a dialog shows its error. */
export type Place = {
  isOpen: () => boolean;
  show: (error: RaisedError | null) => void;
};

type Shown = {
  error: RaisedError;
  /** Raises it as a toast instead. */
  toToast: () => void;
  /** They've pressed or typed since, so they've had their time with it. */
  isNoticed: boolean;
};

/** Every dialog's place, the one opened last at the end. */
const places = new Map<Place, Shown | null>();
/** Raised, and about to be shown. */
const waiting = new Set<Id>();
let raised = 0;

/**
 * Work that raises an error often closes the dialog with the next line. Past
 * this it's clear whether it did, and nobody sees the wait.
 */
const CLOSING_MS = 50;

const openPlace = () =>
  [...places.keys()].findLast((place) => place.isOpen()) ?? null;

/** Shows the error in the dialog that's open, or with `asToast` when none is. */
export function raiseError(
  message: Parameters<typeof toast.error>[0],
  options: ExternalToast | undefined,
  asToast: typeof toast.error,
): Id {
  if (!openPlace()) return asToast(message, options);
  const id = options?.id ?? `dialog-error-${++raised}`;
  const toToast = () => void asToast(message, { ...options, id });
  waiting.add(id);
  setTimeout(() => {
    // Dismissed meanwhile.
    if (!waiting.delete(id)) return;
    const place = openPlace();
    if (!place) return toToast();
    const action = options?.action;
    const error: RaisedError = {
      id,
      message: typeof message === "function" ? message() : message,
      ...(action &&
        typeof action === "object" &&
        "onClick" in action && {
          action: {
            label: action.label,
            onClick: action.onClick as () => void,
          },
        }),
    };
    places.set(place, { error, toToast, isNoticed: false });
    place.show(error);
  }, CLOSING_MS);
  return id;
}

/** Takes an error away, from a dialog or before it showed. */
export function dismissError(id: Id) {
  waiting.delete(id);
  for (const [place, shown] of places)
    if (shown?.error.id === id) clearError(place);
}

/** The errors shown in dialogs, and those about to be. */
export const dialogErrorIds = (): Id[] => [
  ...waiting,
  ...[...places.values()].flatMap((shown) => shown?.error.id ?? []),
];

export function clearError(place: Place) {
  if (!places.get(place)) return;
  places.set(place, null);
  place.show(null);
}

export function noticeError(place: Place) {
  const shown = places.get(place);
  if (shown) shown.isNoticed = true;
}

/**
 * Adds a dialog's place, and answers how to take it away. A dialog that goes by
 * itself just after an error came up, as when its work is done and only a part
 * of it went wrong, leaves the error as a toast.
 */
export function addPlace(place: Place): () => void {
  places.set(place, null);
  return () => {
    const shown = places.get(place);
    places.delete(place);
    if (shown && !shown.isNoticed) shown.toToast();
  };
}
