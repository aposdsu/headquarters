"use client";

import { PersonPicker } from "@/components/log/person-picker";
import { buttonClass } from "@/components/ui/button";
import { DateFilter } from "@/components/ui/date-filter";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useHydrated } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { DATE_CHOICES } from "@/server/audit-kinds";
import { Filters, Option } from "./audit-filters";

export function FilterControls({
  action,
  filters,
  people,
  actions,
  types,
  onChange,
  stacked,
}: {
  action: string;
  filters: Filters;
  people: Option[];
  actions: Option[];
  types: Option[];
  onChange: (patch: Partial<Filters>) => void;
  stacked: boolean;
}) {
  // Without a script the controls are a plain form that reloads the page.
  const hydrated = useHydrated();
  const label = cn("block font-semibold", TYPE.label);
  const select = (
    id: "action" | "type" | "dates",
    name: string,
    first: Option | null,
    options: readonly Option[],
    width: string,
  ) => (
    <div className={stacked ? "" : width}>
      {stacked && (
        <label htmlFor={id} className={label}>
          {name}
        </label>
      )}
      <select
        id={id}
        name={id}
        aria-label={stacked ? undefined : name}
        value={filters[id]}
        onChange={(e) => onChange({ [id]: e.target.value })}
        className={fieldClass()}
      >
        {first && <option value={first.value}>{first.label}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form
      method="get"
      action={action}
      onSubmit={(e) => e.preventDefault()}
      className={stacked ? "flex flex-col gap-4" : "contents"}
    >
      <PersonPicker
        people={people}
        value={filters.person}
        onChange={(person) => onChange({ person })}
        stacked={stacked}
        hydrated={hydrated}
      />
      {select(
        "action",
        "Action",
        { value: "", label: "All actions" },
        actions,
        "w-[160px]",
      )}
      {select(
        "type",
        "Type",
        { value: "", label: "All types" },
        types,
        "w-[180px]",
      )}
      {select("dates", "Dates", null, DATE_CHOICES, "w-[160px]")}
      {(filters.dates === "custom" || !hydrated) && (
        <div
          className={cn(
            "items-center gap-2",
            // Before the scripts run only a custom range has them; without
            // scripts they're how a range is asked for.
            filters.dates === "custom" ? "flex" : "hidden noscript:flex",
          )}
        >
          <label className={TYPE.small}>
            From
            <DateFilter
              name="from"
              value={filters.from}
              start=""
              onChange={(from) => onChange({ from: from ?? "" })}
              className={fieldClass()}
            />
          </label>
          <label className={TYPE.small}>
            To
            <DateFilter
              name="to"
              value={filters.to}
              start=""
              onChange={(to) => onChange({ to: to ?? "" })}
              className={fieldClass()}
            />
          </label>
        </div>
      )}
      {!hydrated && (
        <button
          type="submit"
          className={cn(buttonClass("default"), "hidden noscript:inline-flex")}
        >
          Apply
        </button>
      )}
    </form>
  );
}
