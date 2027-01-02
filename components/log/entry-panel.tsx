"use client";

import { ChevronDown, ChevronUp, Link2, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// One log entry, opened from its row: beside the list on tablet and desktop,
// with no backdrop, so the entry is read against the others and the list
// stays usable; a sheet on phones. Up and Down step through the list.

/** A key press meant for a field, which the panel leaves alone. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.getAttribute("role") === "combobox");

export function EntryPanel({
  title,
  position,
  onPrevious,
  onNext,
  onClose,
  sheet,
  footer,
  children,
}: {
  title: string;
  /** Where it is in the list, such as "2 of 52"; null when it isn't in it. */
  position: string | null;
  onPrevious?: () => void;
  onNext?: () => void;
  onClose: () => void;
  /** On phones it's a sheet. */
  sheet: boolean;
  footer: ReactNode;
  children: ReactNode;
}) {
  const steps = useRef({ onPrevious, onNext, onClose });
  useEffect(() => {
    steps.current = { onPrevious, onNext, onClose };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target)) return;
      const { onPrevious, onNext, onClose } = steps.current;
      if (e.key === "ArrowUp" && onPrevious) {
        e.preventDefault();
        onPrevious();
      } else if (e.key === "ArrowDown" && onNext) {
        e.preventDefault();
        onNext();
      } else if (e.key === "Escape" && !sheet) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheet]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. Try again.");
    }
  };

  if (sheet) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent title={title} changed={false} footer={footer}>
          {children}
        </DialogContent>
      </Dialog>
    );
  }

  const icon = cn(buttonClass("invisible"), "size-10 p-0 lg:size-8");
  return (
    <aside
      aria-label={title}
      className="fixed inset-y-0 right-0 z-40 flex w-[min(480px,100vw)] flex-col border-l border-border-default bg-canvas shadow-overlay motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:[--tw-duration:var(--motion-open-duration)] motion-safe:[--tw-ease:var(--motion-open-ease)]"
    >
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border-default px-2">
        <button
          type="button"
          onClick={() => void copyLink()}
          className={cn(buttonClass("invisible"), "w-auto")}
        >
          <Link2 aria-hidden />
          Copy link
        </button>
        <span className="flex-1" />
        {position && (
          <span className={cn("px-2 text-fg-muted tabular-nums", TYPE.small)}>
            {position}
          </span>
        )}
        <button
          type="button"
          aria-label="Previous"
          disabled={!onPrevious}
          onClick={onPrevious}
          className={icon}
        >
          <ChevronUp aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Next"
          disabled={!onNext}
          onClick={onNext}
          className={icon}
        >
          <ChevronDown aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className={icon}
        >
          <X aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <h2 className={cn("mb-4", TYPE.sectionTitle)}>{title}</h2>
        {children}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-border-default px-4 py-3">
        {footer}
      </div>
    </aside>
  );
}

/** The entry's details: a label and its value a line, in a box. */
export function EntryDetails({
  rows,
}: {
  rows: readonly { label: string; value: ReactNode; mono?: boolean }[];
}) {
  return (
    <dl className="divide-y divide-border-muted rounded-md border border-border-default">
      {rows.map((r) => (
        <div key={r.label} className="flex gap-4 px-4 py-2">
          <dt className={cn("w-24 shrink-0 text-fg-muted", TYPE.small)}>
            {r.label}
          </dt>
          <dd
            className={cn("min-w-0 flex-1 break-words", r.mono && "font-mono")}
          >
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
