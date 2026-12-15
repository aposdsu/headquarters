import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";

// The heat map's week row (DESIGN.md › Components › Heat map › The week row).
// Changing week swaps the grid at once, with no slide. Each control is a link
// to the page's address with another `week`, so it works before the page has
// finished loading; it's a button to assistive technology, since it acts on
// the map. A disabled one has no address.
function Control({
  href,
  disabled,
  className,
  label,
  children,
}: {
  href: string;
  disabled: boolean;
  className: string;
  label?: string;
  children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <button type="button" disabled aria-label={label} className={className}>
        {children}
      </button>
    );
  }
  return (
    <Link href={href} role="button" aria-label={label} className={className}>
      {children}
    </Link>
  );
}

export function WeekRow({
  range,
  previousHref,
  nextHref,
  thisWeekHref,
  onFirstWeek,
  onLastWeek,
}: {
  range: string;
  previousHref: string;
  nextHref: string;
  thisWeekHref: string;
  /** This week: "Previous week" and "This week" are disabled. */
  onFirstWeek: boolean;
  /** The eighth week ahead: HQ reads no further. */
  onLastWeek: boolean;
}) {
  const icon = buttonClass("invisible", "icon", "size-7 lg:size-7");
  return (
    <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-border-default bg-canvas py-1.5 pr-2 pl-1">
      <Control
        href={previousHref}
        disabled={onFirstWeek}
        label="Previous week"
        className={icon}
      >
        <ChevronLeft aria-hidden />
      </Control>
      <h2 className="flex-1 text-center text-base leading-6 font-semibold lg:pl-1 lg:text-left">
        {range}
      </h2>
      <Control
        href={thisWeekHref}
        disabled={onFirstWeek}
        className={buttonClass("default", "small")}
      >
        This week
      </Control>
      <Control
        href={nextHref}
        disabled={onLastWeek}
        label="Next week"
        className={icon}
      >
        <ChevronRight aria-hidden />
      </Control>
    </div>
  );
}
