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

// Every page starts at the same left edge; how far it goes depends on what it
// holds.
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

/** The page frame's drawing, which needs nothing from the shell. */
export function PageFrame({
  title,
  width,
  actions,
  phoneActionsRow = false,
  titleInContent = false,
  sub,
  period,
  parent,
  testing = false,
  children,
}: FrameProps & {
  parent?: ReturnType<typeof parentOf>;
  testing?: boolean;
}) {
  const back = parent && (
    <span className="hidden shrink-0 items-center gap-2 text-xs leading-4.5 lg:flex">
      <Link
        href={parent.href}
        data-way-back=""
        className="flex items-center rounded-sm text-link data-[drop-over]:bg-accent-muted data-[drop-over]:outline data-[drop-over]:outline-accent-emphasis"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {parent.label}
      </Link>
      {!titleInContent && (
        <span aria-hidden className="text-fg-muted">
          /
        </span>
      )}
    </span>
  );
  return (
    <div className={cn("w-full", WIDTH[width])}>
      {titleInContent ? (
        back && <div className="hidden py-2 lg:mt-1 lg:block">{back}</div>
      ) : (
        <header
          className={cn(
            // On desktop, actions that don't fit beside the title go under it.
            "flex min-h-12 items-center gap-2 border-b border-border-default py-2 lg:mt-1 lg:flex-wrap",
            sub && "flex-wrap",
            phoneActionsRow && "max-md:flex-wrap",
          )}
        >
          <div className="contents lg:flex lg:max-w-full lg:min-w-0 lg:grow lg:items-center lg:gap-2">
            {back}
            <h1
              id="page-title"
              tabIndex={-1}
              className="truncate text-xl leading-7 font-semibold lg:min-w-0 lg:text-2xl lg:leading-8 lg:wrap-anywhere lg:whitespace-normal"
            >
              {title}
            </h1>
            {period}
            {testing && (
              <>
                <StatusLabel>Testing</StatusLabel>
                <InfoButton term="Testing">
                  {
                    "Only some people see this page for now. It isn't out for everyone yet."
                  }
                </InfoButton>
              </>
            )}
          </div>
          {actions && (
            <div
              className={cn(
                "ml-auto flex shrink-0 items-center gap-2 lg:ml-0 lg:max-w-full lg:flex-wrap",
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
      <div className="pt-4">{children}</div>
    </div>
  );
}
