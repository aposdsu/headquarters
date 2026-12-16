import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

export const PAGE_SIZES = ["25", "50", "100", "All"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** Rows per page (25, 50, 100 or All) with Previous and Next. */
export function Pagination({
  size,
  onSize,
  from,
  to,
  total,
  onPrevious,
  onNext,
}: {
  size: PageSize;
  onSize: (size: PageSize) => void;
  from: number;
  to: number;
  total: number;
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  return (
    <div className="mt-4 flex items-center justify-between gap-4">
      <label
        className={cn("flex items-center gap-2 text-fg-muted", TYPE.small)}
      >
        Rows per page
        <select
          value={size}
          onChange={(e) => onSize(e.target.value as PageSize)}
          className="h-10 rounded-md border border-border-field bg-canvas px-2 text-fg-default lg:h-8"
        >
          {PAGE_SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-2">
        <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
          {from}–{to} of {total}
        </span>
        <button
          type="button"
          disabled={!onPrevious}
          onClick={onPrevious}
          className={buttonClass("default")}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={!onNext}
          onClick={onNext}
          className={buttonClass("default")}
        >
          Next
        </button>
      </div>
    </div>
  );
}
