"use client";

import { SlidersHorizontal } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { DialogContent } from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  CATEGORY_LABELS,
  filterCount,
  type NotificationCategory,
  type NotificationFilters,
} from "@/server/notifications/model";

// The Filter button and its panel: a popover on tablet and desktop and a
// sheet on phones. The page shows no chips: the button's counter says
// how many filters are on, and "Clear all" is inside the panel.

export type FilterCounts = {
  total: number;
  byCategory: Record<NotificationCategory, number>;
};

const SMALL =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

export function FilterPanel({
  filters,
  counts,
  categories,
  today,
  onChange,
}: {
  filters: NotificationFilters;
  counts: FilterCounts;
  /** The kinds on offer: Blog only while the blog is on. */
  categories: NotificationCategory[];
  /** The chapter's today, "yyyy-mm-dd". */
  today: string;
  onChange: (filters: NotificationFilters) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const on = filterCount(filters);
  const clear = () =>
    onChange({
      categories: [],
      needsAction: false,
      important: false,
      from: "",
      to: "",
    });
  const set = (change: Partial<NotificationFilters>) =>
    onChange({ ...filters, ...change });

  const body = (
    <div className="flex flex-col gap-4">
      <fieldset>
        <legend className="mb-1 font-semibold">Kind</legend>
        {categories.map((c) => (
          <CheckboxRow
            key={c}
            checked={filters.categories.includes(c)}
            onCheckedChange={(checked) =>
              set({
                categories: checked
                  ? [...filters.categories, c]
                  : filters.categories.filter((x) => x !== c),
              })
            }
          >
            {CATEGORY_LABELS[c]}
            <span className="text-fg-muted"> · {counts.byCategory[c]}</span>
          </CheckboxRow>
        ))}
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-semibold">Only</legend>
        <CheckboxRow
          checked={filters.needsAction}
          onCheckedChange={(needsAction) => set({ needsAction })}
          detail="Rows with an action, like Accept spot or Mark as done"
        >
          Needs something from me
        </CheckboxRow>
        <CheckboxRow
          checked={filters.important}
          onCheckedChange={(important) => set({ important })}
        >
          Important, banners and pop-ups
        </CheckboxRow>
      </fieldset>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-2 font-semibold">From</div>
          <DatePicker
            label="From"
            value={filters.from}
            today={today}
            onChange={(from) => set({ from })}
          />
        </div>
        <div>
          <div className="mb-2 font-semibold">To</div>
          <DatePicker
            label="To"
            value={filters.to}
            today={today}
            onChange={(to) => set({ to })}
          />
        </div>
      </div>
    </div>
  );

  const label = (
    <>
      <SlidersHorizontal aria-hidden />
      Filter
      {on > 0 && <span className="tabular-nums">{on}</span>}
    </>
  );

  return (
    <>
      {/* Tablet and desktop: the popover under the button. */}
      <Popover>
        <PopoverTrigger
          className={buttonClass("default", "control", "max-md:hidden")}
        >
          {label}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label="Filter notifications"
          className="w-[360px] max-w-[calc(100vw-32px)] text-sm leading-5"
        >
          {body}
          <button
            type="button"
            onClick={clear}
            className="relative mt-4 text-link before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
          >
            Clear all
          </button>
        </PopoverContent>
      </Popover>

      {/* Phones: a sheet from the bottom, with the live count on the green button. */}
      <DialogPrimitive.Root open={sheetOpen} onOpenChange={setSheetOpen}>
        <DialogPrimitive.Trigger
          className={buttonClass("default", "control", "h-10 md:hidden")}
        >
          {label}
        </DialogPrimitive.Trigger>
        <DialogContent
          title="Filter notifications"
          // Each choice applies at once, so there's nothing to discard.
          changed={false}
          footer={
            <div className="flex items-center gap-2">
              <Button variant="invisible" className="w-auto!" onClick={clear}>
                Clear all
              </Button>
              <Button
                variant="primary"
                className={cn("flex-1")}
                onClick={() => setSheetOpen(false)}
              >
                Show {counts.total}{" "}
                {counts.total === 1 ? "notification" : "notifications"}
              </Button>
            </div>
          }
        >
          <div className={SMALL}>{body}</div>
        </DialogContent>
      </DialogPrimitive.Root>
    </>
  );
}
