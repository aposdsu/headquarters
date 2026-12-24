"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// A form's green submit and default Cancel: under the fields on desktop, in
// the sticky action bar on phones and tablets. A step of a longer task names
// its second button "Back"; the first step's is an invisible "Cancel", or
// nothing where the page has its own way out.

export function FormButtons({
  submit,
  busy,
  busyLabel,
  onCancel,
  cancelLabel = "Cancel",
  quiet = false,
  disabled = false,
  bare = false,
}: {
  /** Its words, or a link in its place when there's nothing left to submit. */
  submit: string | { label: string; href: string };
  busy: boolean;
  busyLabel: string;
  /** Leave out for no second button. */
  onCancel?: () => void;
  cancelLabel?: string;
  /** The second button is invisible on every size, not only in the bar. */
  quiet?: boolean;
  /** The submit button can't be pressed yet. */
  disabled?: boolean;
  /**
   * For a page without the app shell: the bar sits at the bottom of the
   * screen, its buttons lined up with a centred 640px column, and on tablets
   * "Back" comes first.
   */
  bare?: boolean;
}) {
  const buttons = (bar: boolean) => (
    <>
      {typeof submit === "string" ? (
        <Button
          type="submit"
          variant="primary"
          size={bar ? "bar" : "control"}
          busy={busy}
          disabled={disabled}
          className={cn(
            bar && "flex-1 md:flex-none",
            bar && bare && "md:order-1",
          )}
        >
          {busy ? busyLabel : submit}
        </Button>
      ) : (
        <Link
          href={submit.href}
          className={buttonClass(
            "default",
            bar ? "bar" : "control",
            cn(bar && "flex-1 md:flex-none", bar && bare && "md:order-1"),
          )}
        >
          {submit.label}
        </Link>
      )}
      {onCancel && (
        <Button
          variant={quiet || (bar && !bare) ? "invisible" : "default"}
          size={bar ? "bar" : "control"}
          onClick={onCancel}
          disabled={busy}
        >
          {cancelLabel}
        </Button>
      )}
    </>
  );
  return (
    <>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      {/* The bar's room at the end of the page, so the form's last field can
          scroll clear of it. */}
      <div aria-hidden className="h-17.25 lg:hidden" />
      <div
        data-bottom-bar
        className={cn(
          "fixed inset-x-0 z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 md:px-6 lg:hidden",
          bare
            ? "bottom-0 pb-[calc(12px+env(safe-area-inset-bottom))]"
            : "bottom-[calc(3rem+env(safe-area-inset-bottom))] min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24",
        )}
      >
        {bare ? (
          <div className="mx-auto flex w-full max-w-[640px] items-center gap-2">
            {buttons(true)}
          </div>
        ) : (
          buttons(true)
        )}
      </div>
    </>
  );
}
