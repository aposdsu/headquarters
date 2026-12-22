import type { ReactNode } from "react";

// A form's button does nothing without JavaScript, so the screen says so above
// it instead. With JavaScript on this isn't drawn at all.
export function NeedsJavaScriptNote({ children }: { children: ReactNode }) {
  return (
    <noscript>
      <p className="mt-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        {children}
      </p>
    </noscript>
  );
}
