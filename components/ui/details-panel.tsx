"use client";

import { ChevronDown, ChevronUp, Link2, Maximize2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { buttonClass } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { TYPE } from "@/components/ui/type";
import { TABLET_UP } from "@/lib/use-media";
import { cn } from "@/lib/utils";

// On tablet and desktop, a row in a list opens its page in this panel from
// the right, so the list stays in place behind it. Phones open the full page.
// The row is in the list's address, so Back closes the panel and a shared
// link opens it. Up and Down replace the address rather than add to it, so
// Back still closes the panel in one step.

/** Tablets and up open a row in the panel; phones open its page. */
const PANEL_WIDTH = TABLET_UP;

/** Opened from the list in this tab, so closing goes back a step. */
let openedHere = false;

/** The panel's footer: undefined outside a panel, null until it's there. */
const FooterContext = createContext<HTMLElement | null | undefined>(undefined);

/**
 * Inside the details panel, where a page is arranged as on phones.
 *
 * To lay a page out for the panel, give its tablet and desktop classes the
 * `page-md:` and `page-lg:` variants (`max-page-md:` and `max-page-lg:` for
 * phones), which don't apply inside the panel. Server and client parts both
 * work that way, with one class list each. Use this only for what classes
 * can't do, such as leaving a part out.
 */
export function useInPanel(): boolean {
  return useContext(FooterContext) !== undefined;
}

/**
 * Opens a row in the panel: adds it to the list's address, so Back closes
 * the panel again.
 */
export function useOpenPanel() {
  const router = useRouter();
  return (panelHref: string) => {
    openedHere = true;
    router.push(panelHref, { scroll: false });
  };
}

/**
 * Where a page's primary action goes: the sticky action bar on its own page,
 * or the panel's footer, pinned to its bottom.
 */
export function ActionBar({
  className,
  children,
}: {
  /** The action bar's classes on the page itself. */
  className: string;
  children: ReactNode;
}) {
  const footer = useContext(FooterContext);
  if (footer === null) return null;
  if (footer) {
    return createPortal(
      <div className="flex flex-wrap items-center gap-3">{children}</div>,
      footer,
    );
  }
  return (
    <div data-bottom-bar className={className}>
      {children}
    </div>
  );
}

/**
 * A row's link: its page on phones, and the panel on wider screens. Without
 * JavaScript it's the page.
 */
export function PanelLink({
  row,
  href,
  panelHref,
  className,
  children,
  open,
  onKeyUp,
}: {
  /** The row's id, so focus can go back to it when the panel closes. */
  row: string;
  /** The row's own page. */
  href: string;
  /** The list's address with this row open. */
  panelHref: string;
  className?: string;
  children: ReactNode;
  /** This row's panel is open. */
  open?: boolean;
  onKeyUp?: (e: KeyboardEvent<HTMLAnchorElement>) => void;
}) {
  const openPanel = useOpenPanel();
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    if (!window.matchMedia(PANEL_WIDTH).matches) return;
    e.preventDefault();
    openPanel(panelHref);
  };
  return (
    <Link
      href={href}
      prefetch={false}
      onClick={go}
      onKeyUp={onKeyUp}
      aria-current={open ? "true" : undefined}
      data-panel-row={row}
      className={cn(className, open && "bg-control-hover")}
    >
      {children}
    </Link>
  );
}

export function DetailsPanel({
  row,
  title,
  fullPage,
  position,
  previous,
  next,
  close,
  children,
}: {
  /** The open row's id: focus goes back to its `data-panel-row` on close. */
  row: string;
  /** The row's page title, the panel's heading. */
  title: string;
  /** The row's own page; null when it has none, which offers its link. */
  fullPage: string | null;
  /** Where the row is in the list, such as "2 of 52". */
  position: string;
  /** The list's address with the row before or after open; null at the ends. */
  previous: string | null;
  next: string | null;
  /** The list's address with nothing open. */
  close: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Phones open the row's page, a shared link included.
  useEffect(() => {
    if (fullPage && !window.matchMedia(PANEL_WIDTH).matches) {
      router.replace(fullPage);
    }
  }, [fullPage, router]);
  const shut = () => {
    if (openedHere) {
      openedHere = false;
      router.back();
    } else {
      router.replace(close, { scroll: false });
    }
  };
  const step = (to: string | null) =>
    to ? () => router.replace(to, { scroll: false }) : undefined;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. Try again.");
    }
  };
  const icon = cn(buttonClass("invisible"), "size-10 p-0 lg:size-8");
  return (
    <Sheet open onOpenChange={(open) => !open && shut()}>
      <SheetContent
        ref={panel}
        side="right"
        // Focus goes to the panel itself, so a screen reader reads its
        // heading first and Tab reaches the header's buttons next.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          panel.current?.focus();
        }}
        // Focus goes back to the row open last, the one Up and Down reached,
        // even when it was opened by clicking a cell rather than a control.
        onCloseAutoFocus={(e) => {
          // A list can draw a row twice, once for each width; the one on
          // screen is the one to go back to.
          const opener = [
            ...document.querySelectorAll<HTMLElement>(
              `[data-panel-row="${row}"]`,
            ),
          ].find((el) => el.getClientRects().length > 0);
          if (!opener) return;
          e.preventDefault();
          opener.focus();
        }}
      >
        <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border-default px-2">
          {fullPage ? (
            <Link
              href={fullPage}
              // Opening some pages records it (a message report's audit log
              // entry), so the page loads only when it's opened.
              prefetch={false}
              className={cn(buttonClass("invisible"), "h-10 w-auto lg:h-8")}
            >
              <Maximize2 aria-hidden />
              Open full page
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void copyLink()}
              className={cn(buttonClass("invisible"), "h-10 w-auto lg:h-8")}
            >
              <Link2 aria-hidden />
              Copy link
            </button>
          )}
          <span className="flex-1" />
          <span className={cn("px-2 text-fg-muted tabular-nums", TYPE.small)}>
            {position}
          </span>
          <PanelStep label="Previous" onClick={step(previous)} className={icon}>
            <ChevronUp aria-hidden />
          </PanelStep>
          <PanelStep label="Next" onClick={step(next)} className={icon}>
            <ChevronDown aria-hidden />
          </PanelStep>
          <button
            type="button"
            aria-label="Close"
            onClick={shut}
            className={icon}
          >
            <X aria-hidden />
          </button>
        </div>
        <div data-details-panel className="min-h-0 flex-1 overflow-y-auto p-4">
          <SheetTitle className="mb-4 text-xl leading-7 font-semibold wrap-anywhere">
            {title}
          </SheetTitle>
          <FooterContext.Provider value={footer}>
            {children}
          </FooterContext.Provider>
        </div>
        <div
          ref={setFooter}
          data-details-panel
          className="shrink-0 border-t border-border-default px-4 py-3 empty:hidden"
        />
      </SheetContent>
    </Sheet>
  );
}

function PanelStep({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick?: () => void;
  className: string;
  children: ReactNode;
}) {
  // At the ends it's marked disabled rather than made so, so it keeps focus
  // once pressing it reaches the first or last row.
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={!onClick || undefined}
      onClick={onClick}
      className={cn(
        className,
        "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
      )}
    >
      {children}
    </button>
  );
}
