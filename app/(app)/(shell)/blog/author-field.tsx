"use client";

import { useState } from "react";
import { Field, fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/**
 * Filter's "Author": type to narrow the list, then choose with the mouse or
 * the arrow keys and Enter. Empty is anyone.
 */
export function AuthorField({
  authors,
  value,
  onChange,
}: {
  authors: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  // What's typed while the list is open; null while it's closed.
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = text !== null;
  const words = (text ?? "").trim().toLowerCase();
  const choices = [
    ...(words ? [] : [{ id: "", name: "Anyone" }]),
    ...authors.filter((a) => a.name.toLowerCase().includes(words)),
  ];
  const choose = (id: string) => {
    setText(null);
    onChange(id);
  };
  const start = () => {
    setText("");
    setActive(0);
  };
  return (
    <Field id="filter-author" label="Author">
      {(props) => (
        <div className="relative">
          <input
            {...props}
            role="combobox"
            aria-expanded={open}
            aria-controls="filter-author-list"
            aria-autocomplete="list"
            aria-activedescendant={
              open && choices[active] ? `filter-author-${active}` : undefined
            }
            autoComplete="off"
            placeholder="Anyone"
            value={text ?? authors.find((a) => a.id === value)?.name ?? ""}
            onClick={() => !open && start()}
            onBlur={() => setText(null)}
            onChange={(e) => {
              setText(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!open) return start();
                const to = active + (e.key === "ArrowDown" ? 1 : -1);
                setActive(Math.max(0, Math.min(to, choices.length - 1)));
              } else if (e.key === "Enter" && open && choices[active]) {
                e.preventDefault();
                choose(choices[active].id);
              } else if (e.key === "Escape" && open) {
                // Closes the list and leaves the panel open.
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                setText(null);
              }
            }}
            className={fieldClass()}
          />
          {open && (
            <ul
              id="filter-author-list"
              role="listbox"
              aria-label="Authors"
              className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border-default bg-canvas p-1 shadow-overlay"
            >
              {choices.map((a, i) => (
                <li
                  key={a.id}
                  id={`filter-author-${i}`}
                  role="option"
                  aria-selected={a.id === value}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(a.id);
                  }}
                  className={cn(
                    "flex min-h-11 cursor-default items-center rounded-md px-3 hover:bg-control-hover lg:min-h-8",
                    i === active && "bg-control-hover",
                  )}
                >
                  {a.name}
                </li>
              ))}
              {choices.length === 0 && (
                <li className="px-3 py-2 text-fg-muted">No one matches.</li>
              )}
            </ul>
          )}
        </div>
      )}
    </Field>
  );
}
