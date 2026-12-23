"use client";

import { Check } from "lucide-react";
import { useId, useRef, useState } from "react";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { showOption } from "@/lib/show-option";
import { cn } from "@/lib/utils";

// A combobox with search that chooses several, for a long or growing list
// (PNM classes, positions, statuses). It follows the WAI-ARIA combobox
// pattern: the field is a text input, the choices are a listbox that opens
// over what's under it, and each choice is a checkbox row. It stays open
// while the member chooses and closes when focus leaves it; inside a popover
// or a sheet, Escape closes that.

export type MultiOption = { value: string; label: string };

export function MultiCombobox({
  label,
  placeholder,
  options,
  value,
  onChange,
  className,
}: {
  /** What the field is called: "PNM class". */
  label: string;
  /** Shown while nothing is typed and nothing is chosen: "Any PNM class". */
  placeholder: string;
  options: readonly MultiOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  className?: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useKeptControl(root, {
    label,
    get: () => value,
    set: (kept) =>
      onChange(
        options
          .filter((o) => (kept as string[]).includes(o.value))
          .map((o) => o.value),
      ),
  });

  const words = search.trim().toLowerCase();
  const shown = words
    ? options.filter((o) => o.label.toLowerCase().includes(words))
    : options;
  const at = Math.min(active, Math.max(shown.length - 1, 0));
  const chosen = options
    .filter((o) => value.includes(o.value))
    .map((o) => o.label)
    .join(", ");

  function toggle(option: MultiOption) {
    onChange(
      value.includes(option.value)
        ? value.filter((v) => v !== option.value)
        : [...value, option.value],
    );
  }

  return (
    <div
      ref={root}
      className={cn("relative", className)}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget)) {
          setOpen(false);
          setSearch("");
        }
      }}
    >
      <span className="mb-1 block font-semibold">{label}</span>
      <input
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[at] ? `${id}-${at}` : undefined}
        autoComplete="off"
        value={search}
        placeholder={chosen || placeholder}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setSearch(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            const step = e.key === "ArrowDown" ? 1 : -1;
            const next = (at + step + shown.length) % Math.max(shown.length, 1);
            setActive(next);
            showOption(`${id}-${next}`);
          } else if (e.key === "Enter" && open && shown[at]) {
            e.preventDefault();
            toggle(shown[at]);
          }
        }}
        className={cn(
          fieldClass(),
          "placeholder:text-fg-default lg:h-7 lg:px-2",
          !chosen && "placeholder:text-fg-muted",
        )}
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          aria-multiselectable
          className="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-md border border-border-default bg-canvas shadow-overlay"
        >
          {shown.map((o, i) => {
            const on = value.includes(o.value);
            return (
              <li
                key={o.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={on}
                // The field keeps focus, so typing goes on after a choice.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(o)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 px-4 lg:min-h-8 lg:px-3",
                  i === at && "bg-control-hover",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-[3px] border",
                    on
                      ? "border-accent-emphasis bg-accent-emphasis"
                      : "border-border-field bg-canvas",
                  )}
                >
                  {on && (
                    <Check className="size-3 text-white" strokeWidth={2.5} />
                  )}
                </span>
                {o.label}
              </li>
            );
          })}
          {shown.length === 0 && (
            // Placeholder copy, patterned on the picker's "No one matches".
            <li className={cn("px-4 py-2 text-fg-muted", TYPE.small)}>
              Nothing matches &ldquo;{search.trim()}&rdquo;.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
