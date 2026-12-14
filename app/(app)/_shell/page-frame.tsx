"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { parentOf } from "@/server/menu";
import { useShell } from "./nav";

// DESIGN.md › The shell › Page width: every page starts at the same left
// edge; how far it goes depends on what it holds.
const WIDTH = {
  /** Tables, the calendar's grids, the home page's blocks. */
  full: "",
  /** Lists of rows, detail pages and Settings. */
  list: "max-w-[1280px]",
  /** Form fields and their sections. */
  form: "max-w-[640px]",
  /** Paragraphs of reading text. */
  reading: "max-w-[720px]",
};

/**
 * A page inside the shell: its header row (DESIGN.md › Page patterns › Page
 * header) with the way back on desktop for a page below a top-level one, then
 * the page's content at its width. Phones and tablets show the way back in
 * the app bar instead.
 */
export function Page({
  title,
  width,
  actions,
  children,
}: {
  title: string;
  width: keyof typeof WIDTH;
  /** The header row's actions, on its right: the primary one last. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const parent = parentOf(usePathname(), useShell().menu);
  return (
    <div className={cn("w-full", WIDTH[width])}>
      <header className="flex min-h-12 items-center gap-2 border-b border-border-default py-2 lg:mt-1">
        {parent && (
          <span className="hidden items-center gap-2 text-xs leading-[18px] lg:flex">
            <Link href={parent.href} className="flex items-center text-link">
              <ChevronLeft aria-hidden className="size-4" />
              {parent.label}
            </Link>
            <span aria-hidden className="text-fg-muted">
              /
            </span>
          </span>
        )}
        <h1
          id="page-title"
          tabIndex={-1}
          className="truncate text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
        >
          {title}
        </h1>
        {actions && (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {actions}
          </div>
        )}
      </header>
      <div className="pt-4">{children}</div>
    </div>
  );
}
