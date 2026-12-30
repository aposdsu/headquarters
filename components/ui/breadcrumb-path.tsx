"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { openPage } from "@/lib/leaving-page";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";

// Where a page sits, from the top down to itself: links separated by "/",
// ending in the page's own name. Phones hide the middle of a long one.

export type PathStep = {
  label: string;
  href: string;
  /** Moves there without loading the page again, for a page that can. */
  onGo?: () => void;
  /** The folder a dragged row can be dropped into here ("": the top level). */
  dropId?: string;
};

export function BreadcrumbPath({
  label,
  steps,
  shorten,
}: {
  label: string;
  steps: PathStep[];
  /**
   * Phones hide the middle of a long path behind "…". "phones" leaves it to
   * the styles, while the screen's width isn't known.
   */
  shorten: boolean | "phones";
}) {
  const router = useRouter();
  // The first, then "…", then the two above the current one and the current.
  const hidden =
    shorten && steps.length - 4 >= 2 ? steps.slice(1, steps.length - 3) : [];
  const byStyles = shorten === "phones";
  const shown = hidden.length
    ? [
        steps[0],
        null,
        // Still on the page for the wider screens, which hide the "…".
        ...(byStyles ? hidden : []),
        ...steps.slice(steps.length - 3),
      ]
    : steps;
  return (
    <nav aria-label={label}>
      <ol className="flex flex-wrap items-center gap-y-0.5 leading-5.5 lg:leading-5">
        {shown.map((step, i) => (
          <li
            key={step?.href ?? "more"}
            className={cn(
              "flex",
              byStyles && !step && "md:hidden",
              byStyles && step && hidden.includes(step) && "max-md:hidden",
            )}
          >
            {i > 0 && (
              <span aria-hidden className="px-1.5 text-fg-muted">
                /
              </span>
            )}
            {!step ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="small"
                    aria-label={`Show ${hidden.length} more`}
                    className="h-5.5 min-w-7"
                  >
                    <Ellipsis aria-hidden className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {hidden.map((h) => (
                    <DropdownMenuItem
                      key={h.href}
                      onSelect={() =>
                        h.onGo ? h.onGo() : openPage(() => router.push(h.href))
                      }
                    >
                      {h.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : i === shown.length - 1 ? (
              <span aria-current="page" className="font-semibold">
                {step.label}
              </span>
            ) : (
              <Link
                href={step.href}
                prefetch={false}
                data-drop={step.dropId}
                onClick={(e: MouseEvent) => {
                  if (!step.onGo) return;
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) {
                    return;
                  }
                  e.preventDefault();
                  step.onGo();
                }}
                className={cn(
                  "relative rounded-sm text-link data-[drop-over]:bg-accent-muted data-[drop-over]:outline data-[drop-over]:outline-accent-emphasis",
                  // A 44px tap area that leaves the line height alone.
                  "before:absolute before:inset-x-0 before:-inset-y-[11px] lg:before:hidden",
                )}
              >
                {step.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
