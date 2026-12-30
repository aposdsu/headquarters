"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  SORT_WORDS,
  filtersOn,
  parseAddress,
  type FilesAddress,
  type Sort,
} from "@/server/shared-files/address";
import { KIND_FILTER } from "@/server/shared-files/kinds";

// The list's controls: the Sort menu, the filters (three dropdown buttons on
// desktop, a Filter button opening a sheet on phones and a popover on
// tablets) and the chips of the filters that are on. Each one only asks the
// list to change its address.

export type Change = Partial<FilesAddress>;
type Adders = { id: string; name: string }[];

/** A select's "no filter" choice: the select can't hold an empty value. */
const ANY = "any";

const STATUS_WORDS = { opens: "Opens", gone: "No longer available" } as const;

const KIND_CHOICES = [{ value: "", label: "Any kind" }, ...KIND_FILTER];
const STATUS_CHOICES = [
  { value: "", label: "Any" },
  { value: "opens", label: STATUS_WORDS.opens },
  { value: "gone", label: STATUS_WORDS.gone },
];
const adderChoices = (adders: Adders) => [
  { value: "", label: "Anyone" },
  ...adders.map((a) => ({ value: a.id, label: a.name })),
];

// ---- Sort ---------------------------------------------------------------------------

const SORT_ORDER: Sort[] = ["name", "added", "updated"];

/** An icon button on phones, the icon and "Sort" from tablet up. */
export function SortMenu({
  address,
  onSort,
}: {
  address: FilesAddress;
  onSort: (sort: Sort) => void;
}) {
  const Way = address.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={buttonClass(
            "default",
            "control",
            "max-md:size-9 max-md:p-0",
          )}
        >
          <ArrowUpDown aria-hidden />
          <span className="max-md:sr-only">Sort</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuRadioGroup value={address.sort}>
          {SORT_ORDER.map((sort) => (
            // Choosing the checked one again reverses it, so every choice acts.
            <DropdownMenuRadioItem
              key={sort}
              value={sort}
              onSelect={() => onSort(sort)}
            >
              {SORT_WORDS[sort]}
              {sort === address.sort && <Way aria-hidden className="ml-auto" />}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---- Desktop: one dropdown button for each filter ----------------------------------------

function FilterMenu({
  label,
  value,
  choices,
  onChoose,
}: {
  label: string;
  value: string;
  choices: { value: string; label: string }[];
  onChoose: (value: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={buttonClass("default", "control")}>
          {label}
          <ChevronDown aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80">
        <DropdownMenuRadioGroup
          value={value || ANY}
          onValueChange={(v) => onChoose(v === ANY ? "" : v)}
        >
          {choices.map((c) => (
            <DropdownMenuRadioItem key={c.value || ANY} value={c.value || ANY}>
              {c.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DesktopFilters({
  address,
  adders,
  onChange,
}: {
  address: FilesAddress;
  adders: Adders;
  onChange: (change: Change) => void;
}) {
  return (
    <>
      <FilterMenu
        label="Kind"
        value={address.kind}
        choices={KIND_CHOICES}
        onChoose={(kind) => onChange({ kind: parseAddress({ kind }).kind })}
      />
      <FilterMenu
        label="Added by"
        value={address.by}
        choices={adderChoices(adders)}
        onChoose={(by) => onChange({ by })}
      />
      <FilterMenu
        label="Status"
        value={address.status}
        choices={STATUS_CHOICES}
        onChoose={(status) =>
          onChange({ status: parseAddress({ status }).status })
        }
      />
    </>
  );
}

// ---- Phones and tablets: the Filter button and its panel ---------------------------------

function PanelFields({
  address,
  adders,
  onChange,
}: {
  address: FilesAddress;
  adders: Adders;
  onChange: (change: Change) => void;
}) {
  const pick = (choices: { value: string; label: string }[]) =>
    choices.map((c) => ({ value: c.value || ANY, label: c.label }));
  return (
    <div className="flex flex-col gap-4">
      <Field id="filter-kind" label="Kind">
        {(props) => (
          <Select
            {...props}
            value={address.kind || ANY}
            onChange={(v) =>
              onChange({
                kind: parseAddress({ kind: v === ANY ? "" : v }).kind,
              })
            }
            options={pick(KIND_CHOICES)}
          />
        )}
      </Field>
      <Field id="filter-by" label="Added by">
        {(props) => (
          <Select
            {...props}
            value={address.by || ANY}
            onChange={(v) => onChange({ by: v === ANY ? "" : v })}
            options={pick(adderChoices(adders))}
          />
        )}
      </Field>
      <CheckboxRow
        checked={address.status === "gone"}
        onCheckedChange={(on) => onChange({ status: on ? "gone" : "" })}
      >
        Only files that no longer open
      </CheckboxRow>
    </div>
  );
}

const filterButton = (count: number) => (
  <>
    <SlidersHorizontal aria-hidden />
    Filter
    {count > 0 && <span className="tabular-nums">{count}</span>}
  </>
);

/** Phones: a sheet, with Clear all and a green button naming how many files it leaves. */
export function FilterSheet({
  address,
  adders,
  total,
  open,
  onOpen,
  onChange,
  onClear,
}: {
  address: FilesAddress;
  adders: Adders;
  total: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (change: Change) => void;
  onClear: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpen}>
      <button
        type="button"
        onClick={() => onOpen(true)}
        className={buttonClass("default", "control")}
      >
        {filterButton(filtersOn(address))}
      </button>
      <DialogContent
        title="Filter files"
        // Each choice applies at once, so there's nothing to discard.
        changed={false}
        footer={
          <div className="flex items-center gap-2 md:justify-between">
            <Button variant="invisible" className="w-auto!" onClick={onClear}>
              Clear all
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              onClick={() => onOpen(false)}
            >
              Show {total} {total === 1 ? "file" : "files"}
            </Button>
          </div>
        }
      >
        <PanelFields address={address} adders={adders} onChange={onChange} />
      </DialogContent>
    </Dialog>
  );
}

/** Tablets: a 360px popover under the button; the list behind it changes as the filters do. */
export function FilterPopover({
  address,
  adders,
  onChange,
  onClear,
}: {
  address: FilesAddress;
  adders: Adders;
  onChange: (change: Change) => void;
  onClear: () => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={buttonClass("default", "control")}>
          {filterButton(filtersOn(address))}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[360px] max-w-[calc(100vw-32px)]">
        <PanelFields address={address} adders={adders} onChange={onChange} />
        <button
          type="button"
          onClick={onClear}
          className="relative mt-4 text-link before:absolute before:-inset-x-2 before:-inset-y-3"
        >
          Clear all
        </button>
      </PopoverContent>
    </Popover>
  );
}

// ---- Chips ---------------------------------------------------------------------------------

export function Chips({
  address,
  adders,
  onChange,
  onClear,
}: {
  address: FilesAddress;
  adders: Adders;
  onChange: (change: Change) => void;
  onClear: () => void;
}) {
  const chips = [
    address.kind && {
      field: "Kind",
      value: KIND_FILTER.find((k) => k.value === address.kind)?.label ?? "",
      remove: { kind: "" as const },
    },
    address.by && {
      field: "Added by",
      value: adders.find((a) => a.id === address.by)?.name ?? "Someone",
      remove: { by: "" },
    },
    address.status && {
      field: "Status",
      value: STATUS_WORDS[address.status],
      remove: { status: "" as const },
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
        onClick={onClear}
        className={cn("text-link", TYPE.small)}
      >
        Clear filters
      </button>
    </div>
  );
}
