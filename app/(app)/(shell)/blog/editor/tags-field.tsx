"use client";

import { Tag, X } from "lucide-react";
import { useRef, useState } from "react";
import { FieldError, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cleanTag, TAG_MAX, TAGS_MAX } from "@/lib/blog";
import { cn } from "@/lib/utils";

/** Free tags: Enter or a comma turns the words into a chip, with the tags already used offered. */
export function TagsField({
  id,
  used,
  value,
  error,
  onChange,
}: {
  id: string;
  /** The tags other posts have. */
  used: string[];
  value: string[];
  error?: string;
  onChange: (tags: string[]) => void;
}) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const typed = cleanTag(text);
  const offered = typed
    ? used.filter((t) => t.includes(typed) && !value.includes(t)).slice(0, 6)
    : [];
  const full = value.length >= TAGS_MAX;

  const add = (words: string) => {
    const tags = words.split(",").map((t) => cleanTag(t).slice(0, TAG_MAX));
    const next = [...new Set([...value, ...tags.filter(Boolean)])];
    if (next.length > value.length) onChange(next.slice(0, TAGS_MAX));
    setText("");
    setActive(-1);
  };

  return (
    <div>
      <p className="font-semibold">
        <label htmlFor={id}>Tags</label>
        <span className="font-normal text-fg-muted"> (Optional)</span>
      </p>
      <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", TYPE.small)}>
        Press Enter or a comma after each. Up to 8.
      </p>
      <div className="relative mt-2">
        <div
          className={cn(
            fieldClass(error),
            "flex h-auto min-h-9 flex-wrap items-center gap-1.5 py-1 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-(--focus-ring) md:h-auto md:min-h-10 lg:h-auto lg:min-h-8",
          )}
        >
          <Tag aria-hidden className="size-4 shrink-0 text-fg-muted" />
          {value.map((t) => (
            <button
              key={t}
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={(e) => {
                onChange(value.filter((v) => v !== t));
                // The button goes, so the keyboard needs somewhere to be. After
                // a tap this would open a phone's keyboard.
                if (e.detail === 0) input.current?.focus();
              }}
              className={cn(
                "relative inline-flex h-6 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2 pl-2.5 before:absolute before:-inset-x-0.5 before:-inset-y-2.5 hover:bg-control-hover lg:before:hidden",
                TYPE.small,
              )}
            >
              {t}
              <X aria-hidden className="size-3 text-fg-muted" />
            </button>
          ))}
          <input
            ref={input}
            id={id}
            role="combobox"
            aria-expanded={offered.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={
              offered[active] ? `${id}-${active}` : undefined
            }
            aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            autoCapitalize="none"
            // Not disabled, which would drop the focus on the last tag.
            readOnly={full}
            placeholder={value.length ? undefined : "beach, mission-bay"}
            maxLength={TAG_MAX}
            value={text}
            onChange={(e) => {
              if (e.target.value.includes(",")) add(e.target.value);
              else setText(e.target.value);
              setActive(-1);
            }}
            onBlur={() => typed && add(text)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(offered[active] ?? text);
              } else if (e.key === "Backspace" && !text) {
                onChange(value.slice(0, -1));
              } else if (e.key === "Escape") {
                setText("");
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                if (!offered.length) return;
                e.preventDefault();
                const to = active + (e.key === "ArrowDown" ? 1 : -1);
                setActive(Math.max(-1, Math.min(to, offered.length - 1)));
              }
            }}
            className="min-w-24 flex-1 bg-transparent outline-none!"
          />
        </div>
        {offered.length > 0 && (
          <ul
            id={`${id}-list`}
            role="listbox"
            // Placeholder copy, not yet worded by the designer.
            aria-label="Tags already used"
            className="absolute z-20 mt-1 w-full rounded-md border border-border-default bg-canvas p-1 shadow-overlay md:w-80"
          >
            {offered.map((t, i) => (
              <li
                key={t}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                // Before the field loses focus, which would add what's typed.
                onMouseDown={(e) => {
                  e.preventDefault();
                  add(t);
                }}
                className={cn(
                  "flex min-h-11 cursor-default items-center rounded-md px-3 hover:bg-control-hover lg:min-h-8",
                  i === active && "bg-control-hover",
                )}
              >
                {t}
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}
