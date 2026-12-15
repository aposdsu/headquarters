"use client";

import { Copy, Eye } from "lucide-react";
import { toast } from "sonner";
import { buttonClass } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useHydrated } from "@/lib/use-media";

// The profile's interactive bits; the rest of the profile renders on the
// server, so fields the viewer may not see never reach their browser.

/**
 * On the member's own profile only: a 12px eye after a value not every member
 * can see, saying who can as its tooltip and accessible name.
 */
export function WhoCanSee({ who }: { who: string }) {
  return (
    <Tooltip label={who}>
      <span
        tabIndex={0}
        role="img"
        aria-label={who}
        className="ml-1.5 inline-flex rounded-sm align-middle text-fg-muted"
      >
        <Eye aria-hidden className="size-3" />
      </span>
    </Tooltip>
  );
}

/** The copy icon button on the right of a contact fact. */
export function CopyButton({ value, what }: { value: string; what: string }) {
  // Copying needs JavaScript; without it the value stays a link to select.
  if (!useHydrated()) return null;
  return (
    <Tooltip label={`Copy ${what}`}>
      <button
        type="button"
        aria-label={`Copy ${what}`}
        onClick={() =>
          navigator.clipboard.writeText(value).then(
            () => toast.success("Copied."),
            // Placeholder copy, not yet worded by the designer.
            () => toast.error("Couldn't copy. Select the text instead."),
          )
        }
        className={buttonClass("invisible", "icon", "-my-2 ml-auto")}
      >
        <Copy aria-hidden />
      </button>
    </Tooltip>
  );
}
