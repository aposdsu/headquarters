"use client";

import { Check, CircleAlert, Lock, Undo2 } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { PhoneInput } from "@/components/phone-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { PHONE_HELP, typePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  birthdayParts,
  MONTHS,
  readNames,
  readPositions,
  writeNames,
  writePositions,
  type Column,
} from "@/server/members/table-view";

// What opens on top of the grid: the editors of a cell, a value too long for
// its cell, and the note under the selected one. All of it is placed against
// the cell, outside the box that scrolls, so nothing is cut off.

/** How the editor was left, and where the selection goes next. */
export type Move = "down" | "up" | "next" | "previous" | "stay" | null;

type Anchor = () => HTMLElement | null;

export const MENU =
  "rounded-lg border border-border-default bg-popover text-popover-foreground shadow-overlay";

/** A box held against a cell while the page and the table scroll. */
export function Floating({
  anchor,
  place,
  minWidth,
  maxWidth,
  className,
  children,
  onOutside,
  ref,
  ...props
}: {
  anchor: Anchor;
  /** Over the cell, under it, or above when there's no room under. */
  place: "over" | "under" | "note";
  minWidth?: number;
  maxWidth?: number;
  className?: string;
  children: ReactNode;
  /** A press anywhere else. */
  onOutside?: () => void;
  ref?: Ref<HTMLDivElement>;
} & Omit<React.ComponentProps<"div">, "ref">) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties>({ top: 0, left: 0, opacity: 0 });

  useLayoutEffect(() => {
    const put = () => {
      const cell = anchor();
      const self = box.current;
      if (!cell || !self) return;
      const r = cell.getBoundingClientRect();
      const width = self.offsetWidth;
      const height = self.offsetHeight;
      const left = Math.max(
        8,
        Math.min(r.left, document.documentElement.clientWidth - width - 8),
      );
      let top =
        place === "over" ? r.top : r.bottom + (place === "note" ? 4 : 2);
      const below = window.innerHeight - r.bottom;
      if (place !== "over" && below < Math.min(height + 4, 220)) {
        top = Math.max(8, r.top - height - (place === "note" ? 4 : 2));
      }
      setAt((was) =>
        was.top === top && was.left === left && was.opacity === undefined
          ? was
          : { top, left },
      );
    };
    put();
    const resized = new ResizeObserver(put);
    if (box.current) resized.observe(box.current);
    window.addEventListener("scroll", put, true);
    window.addEventListener("resize", put);
    return () => {
      resized.disconnect();
      window.removeEventListener("scroll", put, true);
      window.removeEventListener("resize", put);
    };
  });

  useEffect(() => {
    if (!onOutside) return;
    const press = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onOutside();
    };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [onOutside]);

  const width = () => {
    const cell = anchor()?.getBoundingClientRect().width ?? 0;
    return minWidth === undefined ? undefined : Math.max(minWidth, cell);
  };

  return createPortal(
    <div
      {...props}
      ref={(node) => {
        box.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      style={{
        position: "fixed",
        zIndex: 50,
        minWidth: width(),
        maxWidth:
          maxWidth === undefined ? undefined : Math.max(maxWidth, width() ?? 0),
        ...at,
      }}
      className={className}
    >
      {children}
    </div>,
    document.body,
  );
}

export type Note = { kind: "error" | "was" | "lock" | "say"; text: string };

export function CellNote({
  anchor,
  note,
  id,
}: {
  anchor: Anchor;
  note: Note;
  id: string;
}) {
  const Icon =
    note.kind === "error" ? CircleAlert : note.kind === "was" ? Undo2 : Lock;
  return (
    <Floating
      anchor={anchor}
      place="note"
      className={cn(
        MENU,
        "pointer-events-none flex max-w-80 items-start gap-2 px-3 py-2",
        note.kind === "error" && "border-danger-fg",
        TYPE.small,
      )}
    >
      {note.kind !== "say" && (
        <Icon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            note.kind === "error" ? "text-danger-fg" : "text-fg-muted",
          )}
        />
      )}
      <span id={id}>{note.text}</span>
    </Floating>
  );
}

/** Text typed in the cell itself, growing over its neighbours and wrapping. */
export function TextEditor({
  anchor,
  column,
  label,
  value,
  typed,
  invalid,
  onDone,
}: {
  anchor: Anchor;
  column: Column;
  label: string;
  value: string;
  /** The key that opened it, which starts a new value. */
  typed?: string;
  invalid: boolean;
  /** The value to keep, or null to go back to the one before. */
  onDone: (value: string | null, move: Move) => void;
}) {
  const helpId = useId();
  const long = column.type === "paragraph";
  const phone = column.id === "phone";
  const [text, setText] = useState(() => {
    if (typed === undefined) return value;
    if (!phone) return typed;
    return typePhone({ value: typed, caret: typed.length }, "").value;
  });
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (next: string | null, move: Move) => {
    if (done.current) return;
    done.current = true;
    onDone(next, move);
  };

  useLayoutEffect(() => {
    const el = field.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  useLayoutEffect(() => {
    const el = field.current;
    if (!el || phone) return;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight + 2, 240)}px`;
  }, [text, phone]);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      finish(null, "stay");
    } else if (e.key === "Tab") {
      e.preventDefault();
      finish(text, e.shiftKey ? "previous" : "next");
    } else if (e.key === "Enter" && !(long && e.shiftKey)) {
      e.preventDefault();
      finish(text, e.shiftKey ? "up" : "down");
    }
  };

  const shared = {
    ref: field,
    "aria-label": label,
    "aria-invalid": invalid || undefined,
    onKeyDown,
    onBlur: () => finish(text, null),
    autoComplete: "off",
    className: cn(
      "block w-full bg-canvas px-3 outline-2 -outline-offset-2 outline-accent-emphasis outline-solid",
      "text-base leading-6 lg:text-sm lg:leading-5",
      long ? "py-2" : "py-2.5 lg:py-2",
    ),
  };
  const length = Math.max(...text.split("\n").map((line) => line.length));

  return (
    <Floating
      anchor={anchor}
      place="over"
      minWidth={long ? 360 : Math.min(360, Math.max(0, length * 8 + 32))}
      maxWidth={360}
      className="shadow-overlay"
    >
      {phone ? (
        <>
          <PhoneInput
            {...shared}
            aria-describedby={helpId}
            // Another member's number, never the officer's own.
            autoComplete="off"
            value={text}
            onChange={setText}
          />
          <p
            id={helpId}
            className={cn(
              MENU,
              "mt-1 w-max px-3 py-2 text-fg-muted",
              TYPE.small,
            )}
          >
            {PHONE_HELP}
          </p>
        </>
      ) : (
        <textarea
          {...shared}
          rows={long ? 4 : 1}
          inputMode={column.type === "email" ? "email" : undefined}
          value={text}
          onChange={(e) =>
            setText(long ? e.target.value : e.target.value.replace(/\n/g, ""))
          }
          style={{ resize: "none", minWidth: "100%" }}
        />
      )}
    </Floating>
  );
}

/**
 * The browser's own date field, in the cell. A press opens its calendar too.
 * From the keyboard it stays shut, since an open calendar takes the keys and
 * Enter would keep its highlighted day instead of the one typed.
 */
export function DateEditor({
  anchor,
  label,
  value,
  calendar,
  onDone,
}: {
  anchor: Anchor;
  label: string;
  value: string;
  calendar: boolean;
  onDone: (value: string | null, move: Move) => void;
}) {
  const [text, setText] = useState(value);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (next: string | null, move: Move) => {
    if (done.current) return;
    done.current = true;
    onDone(next, move);
  };
  useLayoutEffect(() => {
    const el = field.current!;
    el.focus({ preventScroll: true });
    if (!calendar) return;
    try {
      el.showPicker();
    } catch {
      // Only a press may open it; the field still takes typing.
    }
  }, [calendar]);
  return (
    <Floating anchor={anchor} place="over" minWidth={160}>
      <input
        ref={field}
        type="date"
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(text, null)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") finish(null, "stay");
          else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            finish(
              text,
              e.key === "Enter" ? "down" : e.shiftKey ? "previous" : "next",
            );
          }
        }}
        className="h-11 w-full bg-canvas px-3 text-base outline-2 -outline-offset-2 outline-accent-emphasis outline-solid lg:h-9 lg:text-sm"
      />
    </Floating>
  );
}

const optionClass = (active: boolean) =>
  cn(
    "flex min-h-11 cursor-default items-center gap-2 rounded-md px-2 lg:min-h-8",
    active && "bg-control-hover",
  );

/** A list with one choice; picking closes it. */
export function ChoiceList({
  anchor,
  column,
  label,
  value,
  saved,
  typed,
  onDone,
  onDismiss,
}: {
  anchor: Anchor;
  column: Column;
  label: string;
  value: string;
  saved: string;
  typed?: string;
  onDone: (value: string | null, move: Move) => void;
  onDismiss: () => void;
}) {
  const id = useId();
  const options = [
    ...(column.id === "status" ? [] : [{ value: "", label: "None" }]),
    ...(column.options ?? []),
  ];
  const find = (letters: string) =>
    options.findIndex((o) =>
      o.label.toLowerCase().startsWith(letters.toLowerCase()),
    );
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      typed ? find(typed) : options.findIndex((o) => o.value === value),
    ),
  );
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => list.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => {
    document
      .getElementById(`${id}-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, id]);

  return (
    <Floating
      anchor={anchor}
      place="under"
      minWidth={220}
      onOutside={onDismiss}
      className={cn(MENU, "max-h-90 overflow-y-auto p-2")}
    >
      <div
        ref={list}
        role="listbox"
        aria-label={label}
        aria-activedescendant={`${id}-${active}`}
        tabIndex={0}
        className="outline-none!"
        onKeyDown={(e) => {
          e.stopPropagation();
          const to = {
            ArrowDown: Math.min(options.length - 1, active + 1),
            ArrowUp: Math.max(0, active - 1),
            Home: 0,
            End: options.length - 1,
          }[e.key];
          if (to !== undefined) setActive(to);
          else if (e.key === "Enter" || e.key === " ") {
            onDone(options[active]!.value, "stay");
          } else if (e.key === "Escape") onDone(null, "stay");
          else if (e.key === "Tab") {
            onDone(null, e.shiftKey ? "previous" : "next");
          } else if (e.key.length === 1 && find(e.key) >= 0) {
            setActive(find(e.key));
          } else return;
          e.preventDefault();
        }}
      >
        {options.map((o, i) => (
          <div
            key={o.value}
            id={`${id}-${i}`}
            role="option"
            aria-selected={o.value === value}
            onPointerMove={() => setActive(i)}
            onClick={() => onDone(o.value, "stay")}
            className={optionClass(i === active)}
          >
            <span className="flex size-4 shrink-0">
              {o.value === value && <Check aria-hidden className="size-4" />}
            </span>
            <span className="flex-1">{o.label}</span>{" "}
            {value !== saved && o.value === saved && (
              <span className={cn("text-fg-muted", TYPE.small)}>Previous</span>
            )}
          </div>
        ))}
      </div>
    </Floating>
  );
}

/** A list with several choices and a search: positions, bigs or littles. */
export function MultiList({
  anchor,
  column,
  label,
  self,
  value,
  saved,
  typed,
  onDone,
  onDismiss,
}: {
  anchor: Anchor;
  column: Column;
  label: string;
  /** The row's member, who can't be their own big or little. */
  self: string;
  value: string;
  saved: string;
  typed?: string;
  onDone: (value: string | null, move: Move) => void;
  onDismiss: (value: string) => void;
}) {
  const id = useId();
  const positions = column.type === "positions";
  const read = (cell: string) =>
    positions
      ? readPositions(cell).held
      : readNames(cell).map((l) => l.memberId);
  // What was chosen when it opened stays on top, wherever it's ticked since.
  const [opened] = useState(() => value);
  const [first] = useState(() => new Set(read(value)));
  const [draft, setDraft] = useState(value);
  const [search, setSearch] = useState(typed ?? "");
  const [active, setActive] = useState(typed ? 0 : -1);
  const [arrowed, setArrowed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current?.focus({ preventScroll: true }), []);

  const chosen = new Set(read(draft));
  const words = search.trim().toLowerCase();
  const wantsPnm = column.id === "littles";
  const options = (column.options ?? [])
    .filter((o) => o.value !== self)
    .filter((o) => !words || o.label.toLowerCase().includes(words))
    .sort(
      (a, b) =>
        Number(first.has(b.value)) - Number(first.has(a.value)) ||
        (positions
          ? 0
          : Number(!!b.pnm === wantsPnm) - Number(!!a.pnm === wantsPnm) ||
            a.label.localeCompare(b.label)),
    );
  // A chapter's members are too many to list; typing finds the rest.
  const shown = positions
    ? options
    : options.filter(
        (o, i) => words || chosen.has(o.value) || first.has(o.value) || i < 20,
      );

  function toggle(option: string, on: boolean) {
    if (positions) {
      const { held, byMistake } = readPositions(draft);
      setDraft(
        writePositions(
          on ? [...held, option] : held.filter((h) => h !== option),
          byMistake,
        ),
      );
    } else {
      const links = readNames(draft).filter((l) => l.memberId !== option);
      const was = readNames(saved).find((l) => l.memberId === option);
      setDraft(
        writeNames(
          on
            ? [...links, { memberId: option, official: was?.official ?? true }]
            : links,
        ),
      );
    }
  }

  const removed = positions
    ? readPositions(saved).held.filter((h) => !chosen.has(h))
    : [];
  const byMistake = positions ? readPositions(draft).byMistake : [];
  const name = (option: string) =>
    column.options?.find((o) => o.value === option)?.label ?? option;

  return (
    <Floating
      anchor={anchor}
      place="under"
      minWidth={320}
      maxWidth={320}
      onOutside={() => onDismiss(draft)}
      role="dialog"
      aria-label={label}
      className={cn(MENU, "flex max-h-90 flex-col p-2")}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onDone(opened, "stay");
        } else if (e.key === "Tab") {
          e.preventDefault();
          onDone(draft, e.shiftKey ? "previous" : "next");
        }
      }}
    >
      <input
        ref={field}
        role="combobox"
        aria-label={positions ? "Find a position" : "Find a member"}
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        placeholder={positions ? "Find a position" : "Find a member"}
        autoComplete="off"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setActive(e.target.value ? 0 : -1);
          setArrowed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setArrowed(true);
            setActive((a) => Math.max(0, Math.min(shown.length - 1, a + step)));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const at = shown[active];
            if (!at) return onDone(draft, "stay");
            // After typing it only ever adds, so a second Enter is never a
            // slip that takes something off.
            toggle(at.value, arrowed ? !chosen.has(at.value) : true);
          }
        }}
        className="mb-2 h-9 w-full shrink-0 rounded-md border border-border-field bg-canvas px-3 text-base lg:h-8 lg:text-sm"
      />
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        aria-multiselectable
        className="min-h-0 overflow-y-auto"
      >
        {shown.map((o, i) => {
          const on = chosen.has(o.value);
          const mistake =
            positions &&
            column.keepsDates &&
            !on &&
            readPositions(saved).held.includes(o.value);
          const link = readNames(draft).find((l) => l.memberId === o.value);
          return (
            <div key={o.value} role="presentation">
              <div
                id={`${id}-${i}`}
                role="option"
                aria-selected={on}
                onClick={() => toggle(o.value, !on)}
                className={optionClass(i === active)}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-[3px] border",
                    on
                      ? "border-accent-emphasis bg-accent-emphasis text-white"
                      : "border-border-field bg-canvas",
                  )}
                >
                  {on && <Check className="size-3" strokeWidth={2.5} />}
                </span>
                {o.label}
              </div>
              {mistake && (
                <label className="flex min-h-11 items-center gap-2 pl-8 lg:min-h-8">
                  <Checkbox
                    label={`Added to ${name(o.value)} by mistake`}
                    checked={byMistake.includes(o.value)}
                    onCheckedChange={(tick) => {
                      const { held } = readPositions(draft);
                      setDraft(
                        writePositions(
                          held,
                          tick
                            ? [...byMistake, o.value]
                            : byMistake.filter((m) => m !== o.value),
                        ),
                      );
                    }}
                  />
                  <span aria-hidden className={TYPE.small}>
                    Added by mistake
                  </span>
                </label>
              )}
              {column.id === "bigs" && link && (
                <label className="flex min-h-11 items-center gap-2 pl-8 lg:min-h-8">
                  <Checkbox
                    label={`${o.label} is an unofficial big`}
                    checked={!link.official}
                    onCheckedChange={(tick) =>
                      setDraft(
                        writeNames(
                          readNames(draft).map((l) =>
                            l.memberId === o.value
                              ? { ...l, official: !tick }
                              : l,
                          ),
                        ),
                      )
                    }
                  />
                  <span aria-hidden className={TYPE.small}>
                    Unofficial
                  </span>
                </label>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-end gap-2 pt-2">
        {removed.length > 0 && (
          <span className={cn("mr-auto text-fg-muted", TYPE.small)}>
            Removes{" "}
            {removed.length === 1
              ? name(removed[0]!)
              : `${removed.length} positions`}
          </span>
        )}
        <Button size="small" onClick={() => onDone(draft, "stay")}>
          Done
        </Button>
      </div>
    </Floating>
  );
}

/** A month and a day. Choosing one never fills in the other. */
export function BirthdayPopover({
  anchor,
  label,
  value,
  onDone,
  onDismiss,
}: {
  anchor: Anchor;
  label: string;
  value: string;
  onDone: (value: string | null, move: Move) => void;
  onDismiss: (value: string) => void;
}) {
  const [{ month, day }, setParts] = useState(() => birthdayParts(value));
  const current = month || day ? `${month}-${day}` : "";
  const first = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => first.current?.focus({ preventScroll: true }), []);
  const select =
    "h-11 rounded-md border border-border-field bg-canvas px-2 text-base lg:h-8 lg:text-sm";
  return (
    <Floating
      anchor={anchor}
      place="under"
      onOutside={() => onDismiss(current)}
      role="dialog"
      aria-label={label}
      className={cn(MENU, "w-70 p-3")}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onDone(null, "stay");
        }
      }}
    >
      <div className="flex gap-2">
        <select
          ref={first}
          aria-label="Month"
          value={month}
          onChange={(e) => setParts({ month: e.target.value, day })}
          className={cn(select, "flex-1")}
        >
          <option value="">—</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={String(i + 1).padStart(2, "0")}>
              {m}
            </option>
          ))}
        </select>
        <select
          aria-label="Day"
          value={day}
          onChange={(e) => setParts({ month, day: e.target.value })}
          className={cn(select, "w-20")}
        >
          <option value="">—</option>
          {Array.from({ length: 31 }, (_, i) => (
            <option key={i} value={String(i + 1).padStart(2, "0")}>
              {i + 1}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-3 flex justify-between gap-2">
        <Button
          size="small"
          variant="invisible"
          onClick={() => setParts({ month: "", day: "" })}
        >
          Clear
        </Button>
        <Button size="small" onClick={() => onDone(current, "stay")}>
          Done
        </Button>
      </div>
    </Floating>
  );
}
