"use client";

import { Button } from "@/components/ui/button";

// The form pattern's green submit and default Cancel (DESIGN.md › Page
// patterns › 4. Form page): under the fields on desktop, in the sticky action
// bar on phones and tablets.

export function FormButtons({
  submit,
  busy,
  busyLabel,
  onCancel,
}: {
  submit: string;
  busy: boolean;
  busyLabel: string;
  onCancel: () => void;
}) {
  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={busy}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {busy ? busyLabel : submit}
      </Button>
      <Button
        variant={bar ? "invisible" : "default"}
        size={bar ? "bar" : "control"}
        onClick={onCancel}
        disabled={busy}
      >
        Cancel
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
