"use client";

import {
  Briefcase,
  Check,
  CircleAlert,
  IdCard,
  KeyRound,
  ListFilter,
  Users,
  X,
} from "lucide-react";
import { Dialog as SheetPrimitive } from "radix-ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  ESCAPE_CLOSES_LIST,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { fieldClass, wrapsValue } from "@/components/ui/field";
import { useReturnFocus } from "@/components/ui/return-focus";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { showOption } from "@/lib/show-option";
import { useVisualViewportRoom } from "@/lib/use-visual-viewport-room";
import { cn } from "@/lib/utils";

// Picker (choosing several members) and its Chosen list. A combobox field: on
// tablet and desktop typing opens the results under it, which stay open until
// Escape or a click outside; on phones tapping opens a sheet with the search
// at the top and "Done" at the bottom. Written to the WAI-ARIA combobox
// pattern, not with a command-menu package.

export type PickableMember = {
  id: string;
  name: string;
  /** What `PickOne` calls it once chosen, where its second line no longer shows. */
  called?: string;
  initials: string;
  /** Their photo link; null or left out shows initials. */
  photoUrl?: string | null;
  /** The second line: "Fall 2025 · Active". */
  detail: string;
  /** For a picker of more than members: what it is. Members when left out. */
  kind?: Kind;
  /** Shown but can't be chosen; `detail` says why. */
  disabled?: boolean;
  /** A third line once chosen, such as the account types one includes. */
  note?: string;
  /** Its line in the results, where that isn't `detail`. */
  found?: string;
  /** "Included with PNMs": something chosen already brings it, so it's ticked and locked. */
  included?: string;
};

export type PickableKind =
  "account-type" | "group" | "position" | "role" | "member";
/** What the picker can offer: those, and the officer's saved filters. */
type Kind = PickableKind | "saved-filter";

// The results' headings, in their order unless a picker gives its own, when a
// picker offers more than members.
const KINDS: { kind: Kind; heading: string }[] = [
  { kind: "saved-filter", heading: "Your saved filters" },
  { kind: "account-type", heading: "Account types" },
  { kind: "group", heading: "Groups" },
  { kind: "position", heading: "Positions" },
  { kind: "role", heading: "Roles" },
  { kind: "member", heading: "Members" },
];
const kindOf = (m: PickableMember) => m.kind ?? "member";
const locked = (m: PickableMember) => m.disabled || Boolean(m.included);

/** A member's circle, or a square for an account type, group or position. */
function PickAvatar({
  m,
  small = false,
}: {
  m: PickableMember;
  /** 24px everywhere, for the chosen one in the field. */
  small?: boolean;
}) {
  const kind = kindOf(m);
  if (kind === "member") {
    return (
      <MemberAvatar
        initials={m.initials}
        photoUrl={m.photoUrl ?? null}
        size={small ? 24 : 32}
        className={small ? undefined : "lg:size-6 lg:text-xs"}
      />
    );
  }
  return (
    <SquareAvatar
      icon={
        kind === "position"
          ? Briefcase
          : kind === "account-type"
            ? IdCard
            : kind === "saved-filter"
              ? ListFilter
              : kind === "role"
                ? KeyRound
                : Users
      }
      size={small ? 24 : 32}
      className={small ? undefined : "lg:size-6"}
    />
  );
}

const MAX_SHOWN = 50;
const CHOSEN_SHOWN = 10;
const PHONE = "(max-width: 47.9375rem)";

/**
 * Opens a picker's phone sheet with focus in its search. autoFocus alone isn't
 * enough over another dialog, which takes focus back until this one is open.
 */
function focusSearch(e: Event) {
  e.preventDefault();
  (e.currentTarget as HTMLElement).querySelector("input")?.focus();
}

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
  order,
  single = false,
  placeholder = "Search members",
  noMatch = (search) => `No members match "${search}".`,
  avatars = true,
  summary,
  initialSearch = "",
  headingNotes,
  describedBy,
  error,
}: {
  /** The id of the field's error, and the error, which turns its border red. */
  describedBy?: string;
  error?: string;
  /** A line at the right of a heading, such as "One saved filter at a time." */
  headingNotes?: Partial<Record<Kind, string>>;
  /** A line pinned to the bottom of the popover, such as what's chosen covers. */
  summary?: string;
  members: PickableMember[];
  /** Events are rows of words, their title and then their date and credit. */
  avatars?: boolean;
  chosen: string[];
  onToggle: (id: string) => void;
  /** Choosing one: no checkboxes. */
  single?: boolean;
  placeholder?: string;
  /** The no-match line, for the search typed. */
  noMatch?: (search: string) => string;
  /** The field's accessible name. */
  label: string;
  /** A muted line under "No members match". */
  noMatchHint?: string;
  autoFocus?: boolean;
  /** Whether the results show (always, outside the popover). */
  open?: boolean;
  /**
   * Asked for on typing and arrow keys, with what's typed. Answers true when a
   * sheet carries the search on, which leaves this field empty.
   */
  onOpen?: (search: string) => boolean | void;
  /** What the search starts with, as when typing in the field opened a sheet. */
  initialSearch?: string;
  onClose?: () => void;
  /** Results in a popover under the field rather than in the flow. */
  floating?: boolean;
  /** The headings' order, when it isn't account types, groups, positions, roles, members. */
  order?: readonly PickableKind[];
}) {
  const [search, setSearch] = useState(initialSearch);
  const [active, setActive] = useState(0);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const needle = search.trim().toLocaleLowerCase();
  const found = needle
    ? members.filter(
        (m) =>
          m.name
            .toLocaleLowerCase()
            .split(/\s+/)
            .some((word) => word.startsWith(needle)) ||
          m.name.toLocaleLowerCase().startsWith(needle),
      )
    : members;
  // Grouped under their headings, in the headings' order.
  const grouped = members.some((m) => m.kind);
  const kinds = order
    ? order.map((kind) => KINDS.find((k) => k.kind === kind)!)
    : KINDS;
  const matches = grouped
    ? kinds.flatMap((k) => found.filter((m) => kindOf(m) === k.kind))
    : found;
  const shown = matches.slice(0, MAX_SHOWN);
  const optionId = (i: number) => `${listId}-${i}`;

  // In a dialog the results can open below what's in sight. The field comes
  // last, so it stays in sight when there isn't room for both.
  useEffect(() => {
    if (!floating || !open) return;
    list.current?.scrollIntoView({ block: "nearest" });
    field.current?.scrollIntoView({ block: "nearest" });
  }, [floating, open, search]);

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
      if (onOpen?.(search)) return setSearch("");
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = Math.min(Math.max(active + step, 0), shown.length - 1);
      setActive(next);
      // The first row's heading comes into view with it.
      if (next <= 0) list.current?.scrollTo({ top: 0 });
      showOption(optionId(next));
    } else if (e.key === "Enter" && open && shown[active]) {
      e.preventDefault();
      if (!locked(shown[active])) onToggle(shown[active].id);
    }
  }

  const results = open && (
    <div
      ref={list}
      // The field keeps focus through a press anywhere in here, and Tab goes
      // past the list rather than stopping on it to scroll.
      onMouseDown={(e) => e.preventDefault()}
      tabIndex={floating ? -1 : undefined}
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
        aria-multiselectable={!single}
        aria-label={label}
        className="py-1"
      >
        {shown.map((m, i) => {
          const picked = chosen.includes(m.id) || Boolean(m.included);
          const line = m.included ?? m.found ?? m.detail;
          const headingNote = headingNotes?.[kindOf(m)];
          const heading =
            grouped && (i === 0 || kindOf(shown[i - 1]) !== kindOf(m))
              ? KINDS.find((k) => k.kind === kindOf(m))!.heading
              : null;
          return [
            heading && (
              <li
                key={`heading-${heading}`}
                role="presentation"
                className={cn(
                  "bg-canvas-subtle px-4 py-1.5 font-semibold text-fg-muted",
                  TYPE.small,
                )}
              >
                {heading}
                {headingNote && (
                  <span className="float-right font-normal">{headingNote}</span>
                )}
              </li>
            ),
            <li
              key={m.id}
              id={optionId(i)}
              role="option"
              aria-selected={picked}
              aria-disabled={locked(m) || undefined}
              onClick={() => !locked(m) && onToggle(m.id)}
              className={cn(
                "flex min-h-14 cursor-pointer items-center gap-3 px-4 lg:min-h-10 lg:gap-2",
                // Clear of the line pinned under the results.
                floating && summary && "scroll-mb-12",
                i === active && "bg-control-hover",
                locked(m) && "cursor-not-allowed opacity-50",
              )}
            >
              {!single && (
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
              )}
              {avatars && <PickAvatar m={m} />}
              <span className="min-w-0 flex-1 lg:flex lg:items-baseline lg:gap-2">
                <span className={cn(TYPE.itemTitle, "block truncate")}>
                  {m.name}
                </span>
                {line && (
                  <span
                    className={cn("block truncate text-fg-muted", TYPE.small)}
                  >
                    {line}
                  </span>
                )}
              </span>
            </li>,
          ];
        })}
      </ul>
      {matches.length > MAX_SHOWN && (
        <p className={cn("px-4 py-2 text-fg-muted", TYPE.small)}>
          Keep typing to narrow it down.
        </p>
      )}
      {matches.length === 0 && (
        <div className="px-4 py-3">
          <p>{noMatch(search.trim())}</p>
          {noMatchHint && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              {noMatchHint}
            </p>
          )}
        </div>
      )}
      {floating && summary && (
        <p
          className={cn(
            "sticky bottom-0 border-t border-border-muted bg-canvas-subtle px-4 py-2 text-fg-muted",
            TYPE.small,
          )}
        >
          {summary}
        </p>
      )}
    </div>
  );

  return (
    <div className={cn(floating ? "relative" : "flex min-h-0 flex-1 flex-col")}>
      <SearchField
        label={label}
        error={error}
        ref={field}
        type="text"
        role="combobox"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        aria-expanded={Boolean(open)}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && shown[active] ? optionId(active) : undefined
        }
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={search}
        onChange={(e) => {
          const typed = e.target.value;
          setSearch(onOpen?.(typed) ? "" : typed);
          setActive(0);
          list.current?.scrollTo({ top: 0 });
        }}
        onKeyDown={key}
        // Only when focus goes to something else here: another window, or a
        // phone's keyboard being hidden, takes it from the field too.
        onBlur={(e) => floating && e.relatedTarget && onClose?.()}
        {...(floating && open && ESCAPE_CLOSES_LIST)}
      />
      {results}
    </div>
  );
}

/** Several members: the field, then the chosen list under it. */
export function MemberPicker({
  id,
  describedBy,
  error,
  members,
  chosen,
  onChange,
  label,
  title,
  noMatchHint,
  chosenDetail = false,
  placeholder,
  errors,
  summary,
  headingNotes,
  inDialog = false,
}: {
  /** For the focus to be moved to it. */
  id?: string;
  /** The id of its error, and the error, which turns its border red. */
  describedBy?: string;
  error?: string;
  headingNotes?: ComponentProps<typeof MemberSearch>["headingNotes"];
  /** In a dialog: no second sheet on phones, the results open under the field. */
  inDialog?: boolean;
  /** A chosen one that's a problem, by id, shown on its row. */
  errors?: Record<string, string>;
  /** In place of "3 chosen" under the results: "3 chosen · Covers 70 members". */
  summary?: string;
  members: PickableMember[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  /** Shows each chosen one's detail line in place of "Member". */
  chosenDetail?: boolean;
  /** The field's accessible name. */
  label: string;
  /** The phone sheet's title. */
  title: string;
  noMatchHint?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useKeptControl(box, {
    label,
    get: () => chosen,
    // Someone kept may no longer be offered.
    set: (kept) =>
      onChange(
        (kept as string[]).filter((id) => members.some((m) => m.id === id)),
      ),
  });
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
        id={id}
        tabIndex={-1}
        className="rounded-md"
        // On phones the field opens the sheet instead of a popover.
        onPointerDownCapture={(e) => {
          if (!inDialog && window.matchMedia(PHONE).matches) {
            e.preventDefault();
            // Where focus goes back to as the sheet closes. Not the field, which
            // would bring the phone's keyboard up again.
            box.current?.focus({ preventScroll: true });
            setTyped("");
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
          placeholder={placeholder}
          open={open}
          onOpen={(typed) => {
            if (inDialog || !window.matchMedia(PHONE).matches)
              return setOpen(true);
            // Typing in the field (a keyboard on a phone) carries on in the sheet.
            setTyped(typed);
            setSheet(true);
            return true;
          }}
          onClose={() => setOpen(false)}
          floating
          summary={summary}
          headingNotes={headingNotes}
          describedBy={describedBy}
          error={error}
        />
      </div>
      <Dialog open={sheet} onOpenChange={setSheet}>
        <DialogContent
          title={title}
          className="h-[90dvh] md:h-auto"
          onOpenAutoFocus={focusSearch}
          footer={
            <PickerFooter count={chosen.length} summary={summary}>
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
            placeholder={placeholder}
            initialSearch={typed}
            headingNotes={headingNotes}
            autoFocus
          />
        </DialogContent>
      </Dialog>
      <ChosenList
        members={members.filter((m) => chosen.includes(m.id))}
        onRemove={toggle}
        detail={chosenDetail}
        errors={errors}
      />
    </div>
  );
}

/** "1 chosen", then the picker's buttons. */
export function PickerFooter({
  count,
  summary,
  children,
}: {
  count: number;
  summary?: string;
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
        {summary ?? `${count} chosen`}
      </span>
      {children}
    </div>
  );
}

/** The x of a chosen one that's a problem, to move the focus to. */
export const wrongChoiceId = (id: string) => `wrong-choice-${id}`;

/** What a picker has picked: a row each with an x, ten at a time. */
export function ChosenList({
  members,
  onRemove,
  detail = false,
  errors,
}: {
  members: PickableMember[];
  onRemove: (id: string) => void;
  detail?: boolean;
  /** A chosen one that's a problem, by id: its row says why in place of its detail. */
  errors?: Record<string, string>;
}) {
  const [all, setAll] = useState(false);
  const lineId = useId();
  if (!members.length) return null;
  const shown = all
    ? members
    : members.filter((m, i) => i < CHOSEN_SHOWN || errors?.[m.id]);
  const more = members.length - shown.length;
  return (
    <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
      {shown.map((m) => (
        <li
          key={m.id}
          className="flex min-h-14 flex-wrap items-center gap-3 border-border-muted px-4 not-first:border-t max-lg:py-1 lg:min-h-11 lg:gap-2"
        >
          {errors?.[m.id] ? (
            <SquareAvatar
              icon={CircleAlert}
              size={32}
              className="bg-danger-muted text-danger-fg shadow-none lg:size-6"
            />
          ) : (
            <PickAvatar m={m} />
          )}
          <span className="min-w-20 flex-1">
            <span className={cn(TYPE.itemTitle, "block truncate")}>
              {m.name}
            </span>
            {errors?.[m.id] ? (
              <span
                id={`${lineId}-${m.id}-error`}
                className={cn("block text-danger-fg", TYPE.small)}
              >
                {errors[m.id]}
              </span>
            ) : (
              <span
                id={`${lineId}-${m.id}`}
                className={cn("block text-fg-muted", TYPE.small)}
              >
                {detail || m.kind ? m.detail : "Member"}
              </span>
            )}
            {(m.included ?? m.note) && (
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {m.included ?? m.note}
              </span>
            )}
          </span>
          <Button
            variant="invisible"
            size="icon"
            aria-label={`Remove ${m.name}`}
            id={errors?.[m.id] && wrongChoiceId(m.id)}
            // Two positions can share a name; the line says whose each is.
            aria-describedby={
              errors?.[m.id]
                ? `${lineId}-${m.id}-error`
                : m.kind === "position"
                  ? `${lineId}-${m.id}`
                  : undefined
            }
            onClick={() => onRemove(m.id)}
            className="-mr-2"
          >
            <X aria-hidden className="text-fg-muted" />
          </Button>
        </li>
      ))}
      {more > 0 && (
        <li className="border-t border-border-muted">
          <button
            type="button"
            onClick={() => setAll(true)}
            aria-label={`Show more chosen, ${shown.length} of ${members.length} shown`}
            className="flex min-h-11 w-full items-center px-4 text-link focus-inside"
          >
            Show more
          </button>
        </li>
      )}
    </ul>
  );
}

/**
 * Choosing one: the search field, then once chosen the field shows the
 * choice (a 24px avatar and the name) with an x to clear it. Popover under
 * the field on tablet and desktop, a sheet on phones. Inside a dialog, which
 * is already a sheet on phones, the results open under the field there too.
 */
export function PickOne({
  id,
  items,
  value,
  onChange,
  label,
  title,
  placeholder,
  noMatch,
  error,
  describedBy,
  inDialog = false,
}: {
  id: string;
  items: PickableMember[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** The field's accessible name. */
  label: string;
  /** The phone sheet's title. */
  title: string;
  placeholder?: string;
  noMatch?: (search: string) => string;
  /** The field's error, which turns its border red. */
  error?: string;
  describedBy?: string;
  /** In a dialog: no second sheet on phones. */
  inDialog?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useKeptControl(box, {
    label,
    get: () => value,
    // Someone kept may no longer be offered.
    set: (kept) => {
      if (kept === null || items.some((m) => m.id === kept)) {
        onChange(kept as string | null);
      }
    },
  });
  const chosen = items.find((m) => m.id === value);
  const choose = (picked: string) => {
    onChange(picked);
    setOpen(false);
    setSheet(false);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const search = (inSheet: boolean) => (
    <MemberSearch
      members={items}
      chosen={[]}
      onToggle={choose}
      label={label}
      single
      placeholder={placeholder}
      noMatch={noMatch}
      {...(inSheet
        ? { autoFocus: true, initialSearch: typed }
        : {
            open,
            onOpen: (search: string) => {
              if (inDialog || !window.matchMedia(PHONE).matches)
                return setOpen(true);
              setTyped(search);
              setSheet(true);
              return true;
            },
            onClose: () => setOpen(false),
            floating: true,
          })}
    />
  );

  return (
    <div>
      {/* One box for both, so focus can go back to it once someone's chosen. */}
      <div
        ref={box}
        id={id}
        tabIndex={-1}
        aria-describedby={describedBy}
        {...(chosen
          ? {
              // Still the field, now showing its choice.
              role: "combobox",
              "aria-label": label,
              "aria-expanded": false,
              className: cn(
                fieldClass(error),
                wrapsValue,
                "flex items-center gap-2 py-px pr-1",
              ),
            }
          : {
              className: "rounded-md",
              onPointerDownCapture: (e: React.PointerEvent) => {
                if (inDialog || !window.matchMedia(PHONE).matches) return;
                e.preventDefault();
                // Where focus goes back to as the sheet closes. Not the field,
                // which would bring the phone's keyboard up again.
                box.current?.focus({ preventScroll: true });
                setTyped("");
                setSheet(true);
              },
            })}
      >
        {chosen ? (
          <>
            <PickAvatar m={chosen} small />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {chosen.called ?? chosen.name}
            </span>
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Clear ${chosen.called ?? chosen.name}`}
              onClick={() => onChange(null)}
              className="size-8 md:size-8 lg:size-6"
            >
              <X aria-hidden className="text-fg-muted" />
            </Button>
          </>
        ) : (
          search(false)
        )}
      </div>
      <Dialog open={sheet} onOpenChange={setSheet}>
        <DialogContent
          title={title}
          className="h-[90dvh] md:h-auto"
          onOpenAutoFocus={focusSearch}
          // The field someone typed in is gone once it shows their choice.
          onCloseAutoFocus={(e) => {
            if (box.current?.querySelector("input")) return;
            e.preventDefault();
            box.current?.focus({ preventScroll: true });
          }}
          footer={
            <Button variant="default" onClick={() => setSheet(false)}>
              Cancel
            </Button>
          }
        >
          {search(true)}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Choosing one, opened from a button ("Add an event"): on tablet and desktop
 * a 360px popover under the button, from its left edge, with the search at
 * its top already focused; on phones a sheet with only its handle above the
 * search. Choosing one closes it.
 */
export function PickFromButton({
  items,
  onPick,
  label,
  placeholder,
  noMatch,
  avatars,
  children,
}: {
  items: PickableMember[];
  onPick: (id: string) => void;
  avatars?: boolean;
  /** The search field's accessible name, and the phone sheet's. */
  label: string;
  placeholder?: string;
  noMatch?: (search: string) => string;
  /** The button's contents. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState<"popover" | "sheet" | null>(null);
  useVisualViewportRoom(open === "sheet");
  const { noteOpener, onCloseAutoFocus } = useReturnFocus();
  const pick = (id: string) => {
    onPick(id);
    setOpen(null);
  };
  const search = (
    <MemberSearch
      members={items}
      chosen={[]}
      onToggle={pick}
      label={label}
      single
      autoFocus
      placeholder={placeholder}
      noMatch={noMatch}
      avatars={avatars}
      onClose={() => setOpen(null)}
    />
  );
  return (
    <>
      <Popover
        open={open === "popover"}
        onOpenChange={(o) => !o && setOpen(null)}
      >
        <PopoverTrigger asChild>
          <Button
            className="w-full md:w-auto"
            onClick={(e) => {
              e.preventDefault();
              setOpen(window.matchMedia(PHONE).matches ? "sheet" : "popover");
            }}
          >
            {children}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="flex max-h-[360px] w-[360px] flex-col md:max-lg:max-h-[400px]"
        >
          {search}
        </PopoverContent>
      </Popover>
      <SheetPrimitive.Root
        open={open === "sheet"}
        onOpenChange={(o) => !o && setOpen(null)}
      >
        <SheetPrimitive.Portal>
          <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-backdrop" />
          <SheetPrimitive.Content
            aria-describedby={undefined}
            onCloseAutoFocus={onCloseAutoFocus}
            className="fixed inset-x-0 bottom-(--keyboard-inset,0px) z-50 flex h-[min(90dvh,calc(var(--visual-viewport-height,100dvh)-var(--toast-room,0px)))] flex-col rounded-t-lg border-t border-border-default bg-canvas pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-overlay"
          >
            {noteOpener}
            <span
              aria-hidden
              className="mx-auto h-1 w-8 shrink-0 rounded-full bg-border-default"
            />
            <SheetPrimitive.Title className="sr-only">
              {label}
            </SheetPrimitive.Title>
            <div className="flex min-h-0 flex-1 flex-col p-4 pt-2">
              {search}
            </div>
          </SheetPrimitive.Content>
        </SheetPrimitive.Portal>
      </SheetPrimitive.Root>
    </>
  );
}
