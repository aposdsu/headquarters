"use client";

import { ArrowUpDown, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { ByWidth } from "@/components/ui/by-width";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { SORTS, type Sort } from "@/lib/blog";
import { DATE_CHOICES, filtersOn, type FeedFilters } from "@/lib/blog-feed";
import { DESKTOP, TABLET_UP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { FeedChoices } from "@/server/blog/feed";
import { AuthorField } from "./author-field";
import { monthName } from "./when";

// The feed's Filter, Sort and the chips of the filters that are on. Each one
// only asks the feed to change its filters.

/** Escape in an open list closes the list, not the panel it's in. */
const closeListFirst = (e: Event) => {
  const el = e.target as HTMLElement;
  if (el.getAttribute("aria-expanded") === "true") e.preventDefault();
};

type Change = Partial<FeedFilters>;
type Props = {
  filters: FeedFilters;
  choices: FeedChoices;
  onChange: (change: Change) => void;
};

/** A select's "no filter" choice: the select can't hold an empty value. */
const ANY = "any";

const READER_CHOICES = [
  { value: "members", label: "Members only" },
  { value: "public", label: "Public" },
];

const CLEAR: Change = {
  category: "",
  tag: "",
  month: "",
  author: "",
  readers: "",
  date: "",
  from: "",
  to: "",
};

function Choice({
  id,
  label,
  any,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  /** The first choice, which filters nothing. */
  any: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Field id={`filter-${id}`} label={label}>
      {(props) => (
        <Select
          {...props}
          value={value || ANY}
          onChange={(v) => onChange(v === ANY ? "" : v)}
          options={[{ value: ANY, label: any }, ...options]}
        />
      )}
    </Field>
  );
}

function PanelFields({ filters, choices, onChange }: Props) {
  const desktop = useMedia(DESKTOP);
  const dates = DATE_CHOICES.filter(
    (c) =>
      (c.value !== "this-term" || choices.thisTerm) &&
      (c.value !== "last-term" || choices.lastTerm),
  );
  return (
    <div className="flex flex-col gap-4">
      <Choice
        id="category"
        label="Category"
        any="Any category"
        value={filters.category}
        options={choices.categories.map((c) => ({
          value: c.id,
          label: c.name,
        }))}
        onChange={(category) => onChange({ category })}
      />
      <AuthorField
        authors={choices.authors}
        value={filters.author}
        onChange={(author) => onChange({ author })}
      />
      <Choice
        id="readers"
        label="Visibility"
        any="Anyone"
        value={filters.readers}
        options={READER_CHOICES}
        onChange={(readers) =>
          onChange({ readers: readers as FeedFilters["readers"] })
        }
      />
      <Choice
        id="date"
        label="Date"
        any="Any time"
        value={filters.date}
        options={dates}
        onChange={(date) =>
          onChange({ date: date as FeedFilters["date"], from: "", to: "" })
        }
      />
      {filters.date === "dates" && (
        <div className="grid gap-3 md:grid-cols-2">
          <DatePicker
            label="From"
            value={filters.from}
            onChange={(from) => onChange({ from })}
            today={choices.today}
          />
          <DatePicker
            label="To"
            value={filters.to}
            onChange={(to) => onChange({ to })}
            today={choices.today}
          />
        </div>
      )}
      {!desktop && choices.months.length > 0 && (
        <Choice
          id="month"
          label="Month"
          any="Any month"
          value={filters.month}
          options={choices.months.map((m) => ({
            value: m.month,
            label: monthName(m.month),
          }))}
          onChange={(month) => onChange({ month })}
        />
      )}
    </div>
  );
}

/** A sheet on phones, with how many posts it leaves; a popover from tablet up. */
export function FilterButton({ total, ...props }: Props & { total: number }) {
  const tabletUp = useMedia(TABLET_UP);
  const [open, setOpen] = useState(false);
  const { filters, onChange } = props;
  const count = filtersOn(filters);
  const inside = (
    <>
      <SlidersHorizontal aria-hidden />
      Filter
      {count > 0 && <Counter>{count}</Counter>}
    </>
  );
  return (
    <ByWidth desktop={tabletUp} at="md">
      {(popover) =>
        popover ? (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button>{inside}</Button>
            </PopoverTrigger>
            <PopoverContent
              aria-label="Filter posts"
              onEscapeKeyDown={closeListFirst}
              className="w-[360px] max-w-[calc(100vw-32px)]"
            >
              <PanelFields {...props} />
              <div className="mt-4 text-right">
                <button
                  type="button"
                  onClick={() => onChange(CLEAR)}
                  className="relative text-link before:absolute before:-inset-x-2 before:-inset-y-3"
                >
                  Clear all
                </button>
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          <Dialog open={open} onOpenChange={setOpen}>
            <Button onClick={() => setOpen(true)} className="h-11">
              {inside}
            </Button>
            <DialogContent
              title="Filter posts"
              // Each choice applies at once, so there's nothing to discard.
              changed={false}
              onEscapeKeyDown={closeListFirst}
              footer={
                <div className="flex items-center gap-2">
                  <Button
                    variant="invisible"
                    className="w-auto!"
                    onClick={() => onChange(CLEAR)}
                  >
                    Clear all
                  </Button>
                  <Button
                    variant="primary"
                    className="flex-1"
                    onClick={() => setOpen(false)}
                  >
                    Show {total} {total === 1 ? "post" : "posts"}
                  </Button>
                </div>
              }
            >
              <PanelFields {...props} />
            </DialogContent>
          </Dialog>
        )
      }
    </ByWidth>
  );
}

const SORT_WORDS: Record<Sort, string> = {
  newest: "Newest",
  oldest: "Oldest",
  "most-read": "Most read",
};

/** A sheet on phones, a menu under the button from tablet up. */
export function SortButton({
  sort,
  onSort,
}: {
  sort: Sort;
  onSort: (sort: Sort) => void;
}) {
  const tabletUp = useMedia(TABLET_UP);
  const [open, setOpen] = useState(false);
  return (
    <ByWidth desktop={tabletUp} at="md">
      {(menu) =>
        menu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={buttonClass()}>
                <ArrowUpDown aria-hidden />
                Sort: {SORT_WORDS[sort]}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              aria-label="Sort posts"
              className="min-w-52"
            >
              <DropdownMenuRadioGroup
                value={sort}
                onValueChange={(s) => onSort(s as Sort)}
              >
                {SORTS.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s}>
                    {SORT_WORDS[s]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Dialog open={open} onOpenChange={setOpen}>
            <Button
              size="icon"
              aria-label={`Sort, ${SORT_WORDS[sort]}`}
              onClick={() => setOpen(true)}
              className="size-11 md:size-11 lg:size-8"
            >
              <ArrowUpDown aria-hidden />
            </Button>
            <DialogContent
              title="Sort posts"
              // Each choice applies at once, so there's nothing to discard.
              changed={false}
              footer={null}
            >
              <RadioGroup
                label="Sort posts"
                hideLabel
                value={sort}
                onChange={(next) => {
                  onSort(next);
                  setOpen(false);
                }}
                options={SORTS.map((s) => ({ value: s, label: SORT_WORDS[s] }))}
              />
            </DialogContent>
          </Dialog>
        )
      }
    </ByWidth>
  );
}

export function Chips({ filters, choices, onChange }: Props) {
  const named = (list: { id: string; name: string }[], id: string) =>
    list.find((x) => x.id === id)?.name ?? "Removed";
  const labelled = (
    list: readonly { value: string; label: string }[],
    value: string,
  ) => list.find((x) => x.value === value)!.label;
  const chips = [
    filters.category && {
      field: "Category",
      value: named(choices.categories, filters.category),
      remove: { category: "" },
    },
    filters.tag && {
      field: "Tag",
      value: filters.tag,
      remove: { tag: "" },
    },
    filters.month && {
      field: "Month",
      value: monthName(filters.month),
      remove: { month: "" },
    },
    filters.author && {
      field: "Author",
      value: named(choices.authors, filters.author),
      remove: { author: "" },
    },
    filters.readers && {
      field: "Visibility",
      value: labelled(READER_CHOICES, filters.readers),
      remove: { readers: "" as const },
    },
    filters.date && {
      field: "Date",
      value:
        [filters.from, filters.to].filter(Boolean).join(" – ") ||
        labelled(DATE_CHOICES, filters.date),
      remove: { date: "" as const, from: "", to: "" },
    },
  ].filter((c) => !!c);
  if (!chips.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3">
      {chips.map((chip) => (
        <button
          key={chip.field}
          type="button"
          onClick={() => onChange(chip.remove)}
          className={cn(
            "relative inline-flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default py-0 pr-2.5 pl-3 hover:bg-control-hover",
            // 44px tall tap area on touch screens.
            "before:absolute before:-inset-x-0 before:-inset-y-1.5 lg:before:hidden",
            TYPE.small,
          )}
        >
          <span className="sr-only">Remove filter: </span>
          <span className="text-fg-muted">{chip.field}</span>{" "}
          <span className="font-semibold text-fg-default">{chip.value}</span>
          <X aria-hidden className="ml-1 size-3 text-fg-muted" />
        </button>
      ))}
      <button
        type="button"
        onClick={() => onChange(CLEAR)}
        className={cn("text-link", TYPE.small)}
      >
        Clear filters
      </button>
    </div>
  );
}

export { CLEAR };
