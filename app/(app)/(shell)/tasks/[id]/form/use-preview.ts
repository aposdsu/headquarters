import { useEffect, useRef, useState } from "react";

/**
 * Whether the preview is open. Opening it adds a history entry, so the
 * browser's Back closes it and leaves the editor, with its unsaved changes.
 */
export function usePreview() {
  const [open, setOpen] = useState(false);
  const link = useRef<HTMLButtonElement>(null);
  // A second Escape before the first Back lands mustn't leave the editor.
  const closing = useRef(false);

  useEffect(() => {
    if (!open) return;
    const back = () => setOpen(false);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [open]);

  return {
    open,
    link,
    show() {
      closing.current = false;
      window.history.pushState(null, "");
      setOpen(true);
    },
    close() {
      if (closing.current) return;
      closing.current = true;
      window.history.back();
    },
  };
}
