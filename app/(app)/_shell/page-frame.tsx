"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { InfoButton } from "@/components/ui/info-button";
import { StatusLabel } from "@/components/ui/status-label";
import { featureForPath } from "@/server/features/list";
import { parentOf } from "@/server/menu";
import { useShell } from "./nav";
import { useNameWayBack } from "./way-back";

// The header row runs the whole width. The content under it starts at the same
// left edge on every page, and how far it goes depends on what it holds.
const WIDTH = {
  /** Tables, the calendar's grids, the home page's blocks. */
  full: "",
  /** Lists of rows and one record's page. */
  list: "max-w-[1280px]",
  /** A feed people read. */
  feed: "max-w-[800px]",
  /** Form fields and their sections. */
  form: "max-w-[640px]",
  /** Paragraphs of reading text. */
  reading: "max-w-[720px]",
};

type FrameProps = {
  title: string;
  width: keyof typeof WIDTH;
  /** The header row's buttons, right-aligned on the title's line. */
  actions?: ReactNode;
  /**
   * On phones the buttons get their own row under the title, sharing its
   * width, so the title has the whole header row to itself.
   */
  phoneActionsRow?: boolean;
  /**
   * The page draws its own h1 (a profile's centred header), so the header
   * row keeps only the way back, on desktop.
   */
  titleInContent?: boolean;
  /**
   * The page's tabs, outside the content's width, so their line runs as far
   * as the header's.
   */
  tabs?: ReactNode;
  /** A line under the title, inside the header. */
  sub?: ReactNode;
  /** The period shown, right after the title ("‹ Spring 2027 ›"). */
  period?: ReactNode;
  /** The way back's name, when it's a record's own ("Beach cleanup"). */
  backLabel?: string;
  /** Where the way back goes, when the address alone can't say. */
  backHref?: string;
  children?: ReactNode;
};

/**
 * A page inside the shell: its header row
 * with the way back on desktop for a page below a top-level one, then
 * the page's content at its width. Phones and tablets show the way back in
 * the app bar instead. A page whose feature is on only for some people,
 * the member among them, shows a "Testing" label after its title.
 */
export function Page(props: FrameProps) {
  const pathname = usePathname();
  const { menu, testing } = useShell();
  const feature = featureForPath(pathname);
  useNameWayBack(pathname, props.backLabel, props.backHref);
  const parent = parentOf(pathname, menu);
  return (
    <PageFrame
      {...props}
      parent={
        parent && props.backLabel
          ? {
              ...parent,
              label: props.backLabel,
              href: props.backHref ?? parent.href,
            }
          : parent
      }
      testing={feature !== null && testing.includes(feature)}
    />
  );
}

/** Desktop's way back, at the start of the header row. */
export function WayBack({
  parent,
  slash = true,
  className,
}: {
  parent: NonNullable<ReturnType<typeof parentOf>>;
  /** The "/" between it and the title. */
  slash?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "hidden shrink-0 items-center gap-2 text-xs leading-4.5 lg:flex",
        className,
      )}
    >
      <Link
        href={parent.href}
        data-way-back=""
        className="flex items-center rounded-sm text-link data-[drop-over]:bg-accent-muted data-[drop-over]:outline data-[drop-over]:outline-accent-emphasis"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {parent.label}
      </Link>
      {slash && (
        <span aria-hidden className="text-fg-muted">
          /
        </span>
      )}
    </span>
  );
}

/** The page frame's drawing, which needs nothing from the shell. */
export function PageFrame({
  title,
  width,
  actions,
  phoneActionsRow = false,
  titleInContent = false,
  sub,
  period,
  tabs,
  parent,
  testing = false,
  children,
}: FrameProps & {
  parent?: ReturnType<typeof parentOf>;
  testing?: boolean;
}) {
  const back = parent && <WayBack parent={parent} slash={!titleInContent} />;
  return (
    <div className="w-full">
      {titleInContent ? (
        back && <div className="hidden py-2 lg:mt-1 lg:block">{back}</div>
      ) : (
        <header
          className={cn(
            // Actions that don't fit beside the title go under it.
            "flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default py-2 lg:mt-1",
          )}
        >
          <div className="flex max-w-full min-w-0 grow items-center gap-2 max-lg:flex-wrap">
            {back}
            <h1
              id="page-title"
              tabIndex={-1}
              className="min-w-0 text-xl leading-7 font-semibold wrap-anywhere outline-none! lg:text-2xl lg:leading-8"
            >
              {title}
            </h1>
            {period}
            {testing && (
              <>
                <StatusLabel>Testing</StatusLabel>
                <InfoButton term="Testing">
                  {"This page isn't available to everyone yet."}
                </InfoButton>
              </>
            )}
          </div>
          {actions && (
            <div
              className={cn(
                "flex max-w-full shrink-0 flex-wrap items-center gap-2",
                phoneActionsRow &&
                  "max-md:basis-full max-md:pb-1 max-md:[&>*]:flex-1",
              )}
            >
              {actions}
            </div>
          )}
          {sub && <p className="basis-full text-fg-muted">{sub}</p>}
        </header>
      )}
      <div className="pt-4">
        {tabs}
        <div className={WIDTH[width]}>{children}</div>
      </div>
    </div>
  );
}
