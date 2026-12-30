import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

export const PAGE_SIZES = ["25", "50", "100", "All"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** Rows per page for a list that grows every year, such as a log. */
export const LONG_PAGE_SIZES = ["50", "100", "250", "500"] as const;
export type LongPageSize = (typeof LONG_PAGE_SIZES)[number];

/**
 * Rows per page (25, 50, 100 or All) with Previous and Next. A list that
 * grows every year leaves out All (`all={false}`), or offers its own `sizes`.
 */
export function Pagination<S extends string = PageSize>({
  all = true,
  sizes,
  size,
  onSize,
  from,
  to,
  total,
  onPrevious,
  onNext,
}: {
  all?: boolean;
  sizes?: readonly S[];
  size: S;
  onSize: (size: S) => void;
  from: number;
  to: number;
  total: number;
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  // Without `sizes`, S is PageSize: the sizes a caller left out are its own.
  const offered =
    sizes ??
    (PAGE_SIZES.filter((s) => all || s !== "All") as unknown as readonly S[]);
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <label
        className={cn("flex items-center gap-2 text-fg-muted", TYPE.small)}
      >
        Rows per page
        <select
          value={size}
          onChange={(e) => {
            const chosen = offered.find((s) => s === e.target.value);
            if (chosen) onSize(chosen);
          }}
          className="h-10 rounded-md border border-border-field bg-canvas px-2 text-fg-default lg:h-8"
        >
          {offered.map((s) => (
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
