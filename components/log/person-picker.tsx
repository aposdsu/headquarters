"use client";

import { useState } from "react";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

/**
 * Choose one person: type to narrow the list, then pick with the mouse or the
 * arrow keys and Enter. Without a script it's a plain select.
 */
export function PersonPicker({
  people,
  value,
  onChange,
  stacked,
  hydrated,
}: {
  people: { value: string; label: string }[];
  value: string;
  onChange: (person: string) => void;
  stacked: boolean;
  hydrated: boolean;
}) {
  const chosen = people.find((p) => p.value === value)?.label ?? "";
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const shown = text ?? chosen;
  const matches = people.filter((p) =>
    p.label.toLowerCase().includes((text ?? "").toLowerCase()),
  );
  const pick = (person: string) => {
    setText(null);
    onChange(person);
  };
  const heading = stacked && (
    <label htmlFor="person" className={cn("block font-semibold", TYPE.label)}>
      Person
    </label>
  );

  if (!hydrated) {
    return (
      <div className={stacked ? "" : "w-[240px]"}>
        {heading}
        <select
          id="person"
          name="person"
          aria-label={stacked ? undefined : "Person"}
          defaultValue={value}
          className={fieldClass()}
        >
          <option value="">All people</option>
          {people.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className={cn("relative", stacked ? "" : "w-[240px]")}>
      {heading}
      <input
        id="person"
        role="combobox"
        aria-label={stacked ? undefined : "Person"}
        aria-expanded={text !== null}
        aria-controls="person-options"
        aria-autocomplete="list"
        aria-activedescendant={
          text !== null && matches[active] ? `person-${active}` : undefined
        }
        autoComplete="off"
        placeholder="All people"
        value={shown}
        onFocus={() => setText("")}
        onBlur={() => setTimeout(() => setText(null), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (text === null) setText("");
            else setActive((a) => Math.min(a + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && text !== null && matches[active]) {
            e.preventDefault();
            pick(matches[active].value);
          } else if (e.key === "Escape" && text !== null) {
            e.preventDefault();
            setText(null);
          }
        }}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          if (!e.target.value && value) onChange("");
        }}
        className={fieldClass()}
      />
      {text !== null && (
        <ul
          id="person-options"
          role="listbox"
          // A list that scrolls is a Tab stop of its own, and this one closes
          // when its field loses focus, which would leave focus nowhere.
          tabIndex={-1}
          aria-label="People"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border-default bg-canvas p-1 shadow-overlay"
        >
          {matches.map((p, i) => (
            <li
              key={p.value}
              id={`person-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p.value);
              }}
              className={cn(
                "cursor-default rounded-md px-3 py-2 hover:bg-control-hover",
                i === active && "bg-control-hover",
              )}
            >
              {p.label}
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-2 text-fg-muted">No one matches.</li>
          )}
        </ul>
      )}
    </div>
  );
}
