"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { MultiCombobox } from "@/components/multi-combobox";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { RosterMember } from "@/server/members/roster";
import { inputClass } from "./manage/cell-editor";
import { TablePanel } from "./manage/table-panel";

// The Members directory's Filter: a PNM class, a position and, where the
// family tree is on, a family. Nothing else is offered here (it's a
// directory, not the officer table).

export type DirectoryFilter = {
  pnmClass: string[];
  position: string[];
  /** A family's id, or "" for any. */
  family: string;
};

export const NO_DIRECTORY_FILTER: DirectoryFilter = {
  pnmClass: [],
  position: [],
  family: "",
};

/** What the filter can choose from, for the members the viewer sees. */
export type DirectoryChoices = {
  pnmClasses: string[];
  positions: string[];
  /** Left out when the family tree is off, or families are hidden from the viewer. */
  families: { id: string; name: string }[] | null;
  /** Each member's family id; members with none are left out. */
  familyOf: Record<string, string>;
};

export const directoryFilterCount = (f: DirectoryFilter) =>
  f.pnmClass.length + f.position.length + (f.family ? 1 : 0);

export function filterDirectory(
  members: RosterMember[],
  filter: DirectoryFilter,
  familyOf: Record<string, string>,
) {
  return members.filter(
    (m) =>
      (!filter.pnmClass.length || filter.pnmClass.includes(m.pnmClass ?? "")) &&
      (!filter.position.length ||
        m.positions.some((p) => filter.position.includes(p))) &&
      (!filter.family || familyOf[m.id] === filter.family),
  );
}

const asOptions = (values: string[]) =>
  values.map((value) => ({ value, label: value }));

export function DirectoryFilterButton({
  wide,
  choices,
  filter,
  onChange,
  count,
}: {
  wide: boolean;
  choices: DirectoryChoices;
  filter: DirectoryFilter;
  onChange: (filter: DirectoryFilter) => void;
  /** How many members the filter leaves. */
  count: number;
}) {
  const [open, setOpen] = useState(false);
  const on = directoryFilterCount(filter);
  return (
    <TablePanel
      wide={wide}
      title="Filter"
      open={open}
      onOpenChange={setOpen}
      footer={
        <>
          <Button
            variant="invisible"
            onClick={() => onChange(NO_DIRECTORY_FILTER)}
          >
            Clear all
          </Button>
          <Button variant="primary" onClick={() => setOpen(false)}>
            Show {count} {count === 1 ? "member" : "members"}
          </Button>
        </>
      }
      button={
        <Button>
          <SlidersHorizontal aria-hidden />
          Filter
          {on > 0 && <span>{on}</span>}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <MultiCombobox
          label="PNM class"
          placeholder="Any PNM class"
          options={asOptions(choices.pnmClasses)}
          value={filter.pnmClass}
          onChange={(pnmClass) => onChange({ ...filter, pnmClass })}
        />
        <MultiCombobox
          label="Position"
          placeholder="Any position"
          options={asOptions(choices.positions)}
          value={filter.position}
          onChange={(position) => onChange({ ...filter, position })}
        />
        {choices.families && (
          <label className="block">
            <span className="mb-1 block font-semibold">Family</span>
            <select
              aria-label="Family"
              value={filter.family}
              onChange={(e) => onChange({ ...filter, family: e.target.value })}
              className={inputClass()}
            >
              <option value="">Any family</option>
              {choices.families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {/* The popover has no footer, so its link sits at the bottom. */}
        {wide && (
          <button
            type="button"
            onClick={() => onChange(NO_DIRECTORY_FILTER)}
            className="self-start text-link"
          >
            Clear all
          </button>
        )}
      </div>
    </TablePanel>
  );
}

/** A chip for each filter that's on; each one removes its filter. */
export function DirectoryChips({
  choices,
  filter,
  onChange,
}: {
  choices: DirectoryChoices;
  filter: DirectoryFilter;
  onChange: (filter: DirectoryFilter) => void;
}) {
  const chips = [
    ...filter.pnmClass.map((v) => ({
      key: `class-${v}`,
      name: "PNM class",
      value: v,
      without: {
        ...filter,
        pnmClass: filter.pnmClass.filter((x) => x !== v),
      },
    })),
    ...filter.position.map((v) => ({
      key: `position-${v}`,
      name: "Position",
      value: v,
      without: {
        ...filter,
        position: filter.position.filter((x) => x !== v),
      },
    })),
    ...(filter.family
      ? [
          {
            key: "family",
            name: "Family",
            value:
              choices.families?.find((f) => f.id === filter.family)?.name ?? "",
            without: { ...filter, family: "" },
          },
        ]
      : []),
  ];
  if (!chips.length) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-3">
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          onClick={() => onChange(chip.without)}
          className={cn(
            "relative flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2.5 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5 lg:before:hidden",
            TYPE.small,
          )}
        >
          <span className="sr-only">Remove filter: </span>
          <span className="text-fg-muted">{chip.name}</span>{" "}
          <span className="font-semibold">{chip.value}</span>
          <X aria-hidden className="size-3" />
        </button>
      ))}
      <button
        type="button"
        onClick={() => onChange(NO_DIRECTORY_FILTER)}
        className="text-link"
      >
        Clear filters
      </button>
    </div>
  );
}
