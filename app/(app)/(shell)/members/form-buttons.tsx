"use client";

import { Button } from "@/components/ui/button";

// A form's green submit and default Cancel: under the fields on desktop, in
// the sticky action bar on phones and tablets. A step of a longer task names
// its second button "Back"; the first step's is an invisible "Cancel".

export function FormButtons({
  submit,
  busy,
  busyLabel,
  onCancel,
  cancelLabel = "Cancel",
  quiet = false,
  disabled = false,
}: {
  submit: string;
  busy: boolean;
  busyLabel: string;
  onCancel: () => void;
  cancelLabel?: string;
  /** The second button is invisible on every size, not only in the bar. */
  quiet?: boolean;
  /** The submit button can't be pressed yet. */
  disabled?: boolean;
}) {
  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={busy}
        disabled={disabled}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {busy ? busyLabel : submit}
      </Button>
      <Button
        variant={bar || quiet ? "invisible" : "default"}
        size={bar ? "bar" : "control"}
        onClick={onCancel}
        disabled={busy}
      >
        {cancelLabel}
      </Button>
    </>
  );
  return (
    <>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div className="fixed inset-x-0 bottom-[calc(48px+env(safe-area-inset-bottom))] z-20 flex min-h-[69px] items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[480px]:bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden">
        {buttons(true)}
      </div>
    </>
  );
}
