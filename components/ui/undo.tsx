import type { ExternalToast } from "sonner";
import { Kbd } from "./kbd";

// Whether the last thing pressed was a key. Someone using the keyboard is shown
// the way to Undo; after a click or a tap it would only be in the way.
let lastWasKey = false;
export function notePresses() {
  const key = () => void (lastWasKey = true);
  const pointer = () => void (lastWasKey = false);
  window.addEventListener("keydown", key, true);
  window.addEventListener("pointerdown", pointer, true);
  return () => {
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("pointerdown", pointer, true);
  };
}

function Hint({ seen }: { seen: boolean }) {
  // Only ever drawn in the browser, since a toast is.
  const mac = navigator.platform.startsWith("Mac");
  return (
    <span className="contents pointer-coarse:hidden">
      {/* Placeholder copy for a Mac's key, not yet worded by the designer. */}
      <span className="sr-only">
        {`Press ${mac ? "Option" : "Alt"}+T, then Enter, to undo.`}
      </span>
      {seen && (
        <Kbd aria-hidden className="order-1">
          {mac ? "⌥T" : "Alt+T"}
        </Kbd>
      )}
    </span>
  );
}

/**
 * What a toast needs to offer Undo: the button, long enough to press it, and
 * how to reach it from the keyboard, which screen readers hear every time.
 *
 *     toast.success("Removed.", withUndo(() => putBack(file)));
 */
export const withUndo = (undo: () => void): ExternalToast => ({
  duration: 8000,
  action: { label: "Undo", onClick: undo },
  // The library's place for a second button, which holds anything.
  cancel: <Hint seen={lastWasKey} />,
});
