"use client";

import { Check, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// Picker (choosing several members) and its Chosen list. A combobox field: on
// tablet and desktop typing opens the results under it, which stay open until
// Escape or a click outside; on phones tapping opens a sheet with the search
// at the top and "Done" at the bottom. Written to the WAI-ARIA combobox
// pattern, not with a command-menu package.

export type PickableMember = {
  id: string;
  name: string;
  initials: string;
  /** The second line: "Fall 2025 · Active". */
  detail: string;
};

const MAX_SHOWN = 50;
const CHOSEN_SHOWN = 10;
const PHONE = "(max-width: 767px)";

/** The search field and its results, for the picker's popover, its phone sheet, or a dialog. */
export function MemberSearch({
  members,
  chosen,
  onToggle,
  label,
  noMatchHint,
  autoFocus = false,
  open = true,
  onOpen,
  onClose,
  floating = false,
}: {
  members: PickableMember[];
  chosen: string[];
  onToggle: (id: string) => void;
  /** The field's accessible name. */
  label: string;
  /** A muted line under "No members match". */
  noMatchHint?: string;
  autoFocus?: boolean;
  /** Whether the results show (always, outside the popover). */
  open?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  /** Results in a popover under the field rather than in the flow. */
  floating?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const needle = search.trim().toLocaleLowerCase();
  const matches = needle
    ? members.filter(
        (m) =>
          m.name
            .toLocaleLowerCase()
            .split(/\s+/)
            .some((word) => word.startsWith(needle)) ||
          m.name.toLocaleLowerCase().startsWith(needle),
      )
    : members;
  const shown = matches.slice(0, MAX_SHOWN);
  const optionId = (i: number) => `${listId}-${i}`;

  // Closing clears the search, so the next search starts afresh.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setSearch("");
      setActive(0);
    }
  }

  function key(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      if (open && onClose) {
        e.preventDefault();
        onClose();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      onOpen?.();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => Math.min(Math.max(a + step, 0), shown.length - 1));
    } else if (e.key === "Enter" && open && shown[active]) {
      e.preventDefault();
      onToggle(shown[active].id);
    }
  }

  const results = open && (
    <div
      className={cn(
        "overflow-y-auto bg-canvas",
        floating
          ? "absolute inset-x-0 top-full z-20 mt-1 max-h-[360px] min-w-[320px] rounded-md border border-border-default shadow-overlay md:max-lg:max-h-[400px]"
          : "mt-2 min-h-0 flex-1",
      )}
    >
      <ul
        id={listId}
        role="listbox"
        aria-multiselectable
        aria-label={label}
        className="py-1"
      >
        {shown.map((m, i) => {
          const picked = chosen.includes(m.id);
          return (
            <li
              key={m.id}
              id={optionId(i)}
              role="option"
              aria-selected={picked}
              // Keeps focus in the field, so typing carries on after a click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onToggle(m.id)}
              className={cn(
                "flex min-h-14 cursor-pointer items-center gap-3 px-4 lg:min-h-10 lg:gap-2",
                i === active && "bg-control-hover",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-[3px] border",
                  picked
                    ? "border-accent-emphasis bg-accent-emphasis"
                    : "border-border-field bg-canvas",
                )}
              >
                {picked && (
                  <Check className="size-3 text-white" strokeWidth={2.5} />
                )}
              </span>
              <MemberAvatar
                initials={m.initials}
                size={32}
                className="lg:size-6 lg:text-xs"
              />
              <span className="min-w-0 flex-1 lg:flex lg:items-baseline lg:gap-2">
                <span className={cn(TYPE.itemTitle, "block truncate")}>
                  {m.name}
                </span>
                {m.detail && (
                  <span
                    className={cn("block truncate text-fg-muted", TYPE.small)}
                  >
                    {m.detail}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {matches.length > MAX_SHOWN && (
        <p className={cn("px-4 py-2 text-fg-muted", TYPE.small)}>
          Keep typing to narrow it down.
        </p>
      )}
      {matches.length === 0 && (
        <div className="px-4 py-3">
          <p>{`No members match "${search.trim()}".`}</p>
          {noMatchHint && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              {noMatchHint}
            </p>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className={cn(floating ? "relative" : "flex min-h-0 flex-1 flex-col")}>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded={Boolean(open)}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && shown[active] ? optionId(active) : undefined
          }
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder="Search members"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setActive(0);
            onOpen?.();
          }}
          onKeyDown={key}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      {results}
    </div>
  );
}

/** Several members: the field, then the chosen list under it. */
export function MemberPicker({
  members,
  chosen,
  onChange,
  label,
  title,
  noMatchHint,
}: {
  members: PickableMember[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  /** The field's accessible name. */
  label: string;
  /** The phone sheet's title. */
  title: string;
  noMatchHint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = (id: string) =>
    onChange(
      chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id],
    );

  // A click outside closes the results.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div>
      <div
        ref={box}
        // On phones the field opens the sheet instead of a popover.
        onPointerDownCapture={(e) => {
          if (window.matchMedia(PHONE).matches) {
            e.preventDefault();
            setSheet(true);
          }
        }}
      >
        <MemberSearch
          members={members}
          chosen={chosen}
          onToggle={toggle}
          label={label}
          noMatchHint={noMatchHint}
          open={open}
          onOpen={() => !window.matchMedia(PHONE).matches && setOpen(true)}
          onClose={() => setOpen(false)}
          floating
        />
      </div>
      <Dialog open={sheet} onOpenChange={setSheet}>
        <DialogContent
          title={title}
          className="h-[90dvh] md:h-auto"
          footer={
            <PickerFooter count={chosen.length}>
              <Button variant="primary" onClick={() => setSheet(false)}>
                Done
              </Button>
            </PickerFooter>
          }
        >
          <MemberSearch
            members={members}
            chosen={chosen}
            onToggle={toggle}
            label={label}
            noMatchHint={noMatchHint}
            autoFocus
          />
        </DialogContent>
      </Dialog>
      <ChosenList
        members={members.filter((m) => chosen.includes(m.id))}
        onRemove={toggle}
      />
    </div>
  );
}

/** "1 chosen", then the picker's buttons. */
export function PickerFooter({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full flex-col items-stretch gap-2 md:flex-row md:items-center md:justify-end">
      <span
        className={cn(
          "text-center text-fg-muted md:mr-auto md:text-left",
          TYPE.small,
        )}
      >
        {count} chosen
      </span>
      {children}
    </div>
  );
}

/** What a picker has picked: a row each with an x, ten at a time. */
export function ChosenList({
  members,
  onRemove,
}: {
  members: PickableMember[];
  onRemove: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (!members.length) return null;
  const shown = all ? members : members.slice(0, CHOSEN_SHOWN);
  return (
    <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
      {shown.map((m) => (
        <li
          key={m.id}
          className="flex min-h-14 items-center gap-3 border-border-muted px-4 not-first:border-t lg:min-h-11 lg:gap-2"
        >
          <MemberAvatar
            initials={m.initials}
            size={32}
            className="lg:size-6 lg:text-xs"
          />
          <span className="min-w-0 flex-1">
            <span className={cn(TYPE.itemTitle, "block truncate")}>
              {m.name}
            </span>
            <span className={cn("block text-fg-muted", TYPE.small)}>
              Member
            </span>
          </span>
          <Button
            variant="invisible"
            size="icon"
            aria-label={`Remove ${m.name}`}
            onClick={() => onRemove(m.id)}
            className="-mr-2"
          >
            <X aria-hidden className="text-fg-muted" />
          </Button>
        </li>
      ))}
      {!all && members.length > CHOSEN_SHOWN && (
        <li className="border-t border-border-muted">
          <button
            type="button"
            onClick={() => setAll(true)}
            className="flex min-h-11 w-full items-center px-4 text-link"
          >
            Show {members.length - CHOSEN_SHOWN} more
          </button>
        </li>
      )}
    </ul>
  );
}
