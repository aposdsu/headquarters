import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// The heat map's week row.
// Changing week swaps the grid at once, with no slide. Each control is a link
// to the page's address with another `week`, so it works before the page has
// finished loading; it's a button to assistive technology, since it acts on
// the map. A disabled one has no address.
function Control({
  href,
  onPress,
  disabled,
  className,
  label,
  children,
}: {
  href?: string;
  /** Acts in place, as a button, for a map that isn't a page of its own. */
  onPress?: () => void;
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
  if (onPress) {
    return (
      <button
        type="button"
        aria-label={label}
        className={className}
        onClick={onPress}
      >
        {children}
      </button>
    );
  }
  return (
    <Link
      href={href ?? ""}
      role="button"
      aria-label={label}
      className={className}
    >
      {children}
    </Link>
  );
}

export function WeekRow({
  range,
  previousHref,
  nextHref,
  thisWeekHref,
  onPrevious,
  onNext,
  onThisWeek,
  onFirstWeek,
  onLastWeek,
  className,
}: {
  range: string;
  previousHref?: string;
  nextHref?: string;
  thisWeekHref?: string;
  /** Instead of the addresses: the row's controls act in place. */
  onPrevious?: () => void;
  onNext?: () => void;
  onThisWeek?: () => void;
  className?: string;
  /** This week: "Previous week" and "This week" are disabled. */
  onFirstWeek: boolean;
  /** The eighth week ahead: HQ reads no further. */
  onLastWeek: boolean;
}) {
  const icon = buttonClass("invisible", "icon", "size-7 md:size-7 lg:size-7");
  return (
    <div
      className={cn(
        "sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-border-default bg-canvas py-1.5 pr-2 pl-1",
        className,
      )}
    >
      <Control
        href={previousHref}
        onPress={onPrevious}
        disabled={onFirstWeek}
        label="Previous week"
        className={icon}
      >
        <ChevronLeft aria-hidden />
      </Control>
      <h2 className="min-w-24 flex-1 text-center text-base leading-6 font-semibold lg:pl-1 lg:text-left">
        {range}
      </h2>
      <Control
        href={thisWeekHref}
        onPress={onThisWeek}
        disabled={onFirstWeek}
        className={buttonClass("default", "small")}
      >
        This week
      </Control>
      <Control
        href={nextHref}
        onPress={onNext}
        disabled={onLastWeek}
        label="Next week"
        className={icon}
      >
        <ChevronRight aria-hidden />
      </Control>
    </div>
  );
}
