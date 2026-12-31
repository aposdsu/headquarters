"use client";

import { Check, Search, Settings, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useRouter } from "next/navigation";
import {
  createContext,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Kbd } from "@/components/ui/kbd";
import { useReturnFocus } from "@/components/ui/return-focus";
import { openPage } from "@/lib/leaving-page";
import { cn } from "@/lib/utils";
import type { SearchGroup, SearchRow, SearchType } from "@/server/search";
import { fieldTap } from "@/components/ui/field";
import { ICONS, useShell } from "./nav";

// HQ's Search: a dialog on tablets and
// desktops, the whole screen on phones, opened from the Search buttons or
// with / or Ctrl+K. It finds things; it never does them. Results come from
// /api/search, which sends only what this member may see.

/** The choices under the field, in the order they show. */
export const TYPES: readonly { type: SearchType; label: string }[] = [
  { type: "members", label: "Members" },
  { type: "groups", label: "Groups and positions" },
  { type: "events", label: "Events" },
  { type: "pages", label: "Pages" },
  { type: "announcements", label: "Announcements" },
  { type: "blog-posts", label: "Blog posts" },
];
const ALL_TYPES = TYPES.map((t) => t.type);

/** On to start: announcements and blog posts only when asked. */
const STARTING_TYPES: readonly SearchType[] = [
  "members",
  "groups",
  "events",
  "pages",
];

/** The choices this member has: only while the feature is switched on. */
export function useSearchTypes() {
  const { announcements, blog } = useShell();
  return TYPES.filter(
    (t) =>
      (t.type !== "announcements" || announcements) &&
      (t.type !== "blog-posts" || blog),
  );
}

/** The types off to start, each as one result, for "1 blog post matches." */
export const INCLUDE: Partial<Record<SearchType, string>> = {
  announcements: "announcement",
  "blog-posts": "blog post",
};

export const typeLabel = (type: SearchType) =>
  TYPES.find((t) => t.type === type)!.label;

export const searchPageHref = (q: string, types: readonly SearchType[]) =>
  `/search?q=${encodeURIComponent(q)}&types=${types.join(",")}`;

// Small text: 13px on phones, 14px on tablets, 12px on desktop.
export const SMALL =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";
const INPUT = "text-base leading-6 lg:text-sm lg:leading-5";

const OpenSearch = createContext<() => void>(() => {});

/** Opens Search; the Search buttons call it instead of following their link. */
export const useOpenSearch = () => use(OpenSearch);

/** Holds Search for the shell, and opens it with / or Ctrl+K (⌘K). */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { noteOpener, onCloseAutoFocus } = useReturnFocus();
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      const slash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey;
      const k = e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey);
      if (slash || k) {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <OpenSearch value={() => setOpen(true)}>
      {children}
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 hidden bg-backdrop md:block" />
          <Dialog.Content
            aria-describedby={undefined}
            // The field takes focus, not the first chip.
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={onCloseAutoFocus}
            className="fixed inset-0 z-50 flex flex-col bg-canvas max-md:pb-(--toast-room,0px) md:inset-auto md:top-[15dvh] md:left-[calc(50%+48px)] md:max-h-[min(70dvh,calc(85dvh-var(--toast-room,0px)))] md:w-[min(640px,calc(100vw-144px))] md:-translate-x-1/2 md:rounded-lg md:border md:border-border-default md:shadow-overlay lg:left-1/2 lg:w-[min(640px,calc(100vw-48px))]"
          >
            {noteOpener}
            <Dialog.Title className="sr-only">Search</Dialog.Title>
            <SearchBox onDone={() => setOpen(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </OpenSearch>
  );
}

/** Whether a media query matches, such as "(min-width: 48rem)" for a tablet or wider. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * Fetches results as the text changes, after a pause. The last results stay
 * up while the next ones load; `current` is only the results for what's typed.
 * `asked` is the types to fetch, comma-separated.
 */
function useResults(text: string, pause: number, asked: string) {
  const q = text.trim();
  const [result, setResult] = useState<{
    q: string;
    groups: SearchGroup[];
  } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [slow, setSlow] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!q) return;
    const abort = new AbortController();
    // A skeleton only once loading takes over 300ms, so quick answers don't flash one.
    const late = setTimeout(() => setSlow(q), pause + 300);
    const start = setTimeout(async () => {
      setFailed(null);
      try {
        const response = await fetch(
          `/api/search?q=${encodeURIComponent(q)}&types=${asked}`,
          // engineering-principles.md › Failure in the UI: 15 seconds at most.
          {
            signal: AbortSignal.any([
              abort.signal,
              AbortSignal.timeout(15_000),
            ]),
          },
        );
        if (!response.ok) throw new Error(`Search answered ${response.status}`);
        setResult({ q, groups: (await response.json()) as SearchGroup[] });
      } catch {
        if (!abort.signal.aborted) setFailed(q);
      } finally {
        clearTimeout(late);
      }
    }, pause);
    return () => {
      clearTimeout(start);
      clearTimeout(late);
      abort.abort();
    };
  }, [q, pause, attempt, asked]);
  return {
    shown: result?.groups ?? null,
    current: result?.q === q ? result.groups : null,
    failed: failed === q,
    slow: slow === q && result?.q !== q,
    retry: () => setAttempt((n) => n + 1),
  };
}

/** The matched letters in 600, the rest as they are. */
export function Highlight({ text, match }: { text: string; match: string }) {
  const at = match ? text.toLowerCase().indexOf(match.toLowerCase()) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <b className="font-semibold text-fg-default">
        {text.slice(at, at + match.length)}
      </b>
      {text.slice(at + match.length)}
    </>
  );
}

/** A result's icon, or a member's avatar (24px on desktop, 32px elsewhere). */
export function ResultIcon({ icon }: { icon: SearchRow["icon"] }) {
  if (typeof icon === "object") {
    return (
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-avatar-bg text-[0.8125rem] font-semibold text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)] lg:size-6 lg:text-xs"
      >
        {icon.initials}
      </span>
    );
  }
  const Icon = icon === "settings" ? Settings : ICONS[icon];
  return <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />;
}

/** A result's name with its detail beside it, or under it when both don't fit. */
export function ResultWords({
  row,
  match,
}: {
  row: Pick<SearchRow, "label" | "detail">;
  match: string;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
      <span className="max-w-full grow truncate">
        <Highlight text={row.label} match={match} />
      </span>
      {row.detail && (
        <span className={cn("max-w-full text-fg-muted", SMALL)}>
          {" "}
          {row.detail}
        </span>
      )}
    </span>
  );
}

/** A toggle chip for one type: on shows a check and an accent outline. */
export function TypeChip({
  label,
  on,
  onToggle,
  count,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      // A 44px tap area on phones and tablets around the 32px chip.
      className="relative flex min-h-8 max-w-full shrink-0 items-center gap-1 rounded-full border px-3 py-0.5 text-left text-[0.8125rem] leading-4.5 before:absolute before:inset-x-0 before:-inset-y-1.5 aria-pressed:border-accent-emphasis aria-pressed:bg-accent-muted aria-pressed:text-fg-default aria-[pressed=false]:border-border-default aria-[pressed=false]:bg-button-default aria-[pressed=false]:text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5 lg:before:hidden"
    >
      {on && <Check aria-hidden className="size-3" />}
      {label}
      {count !== undefined && <span className="tabular-nums"> {count}</span>}
    </button>
  );
}

/** The no-match style: one muted line, centred. */
function Note({ children }: { children: ReactNode }) {
  return <p className="p-8 text-center text-fg-muted">{children}</p>;
}

const cut = (text: string) =>
  text.length > 40 ? `${text.slice(0, 40)}…` : text;

/** What's inside the dialog. A new one each time Search opens, so its choices reset. */
function SearchBox({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const isWide = useMedia("(min-width: 48rem)");
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const offered = useSearchTypes();
  const [types, setTypes] = useState<SearchType[]>([...STARTING_TYPES]);
  // Every type offered, so an off one can say it would match.
  const { shown, current, failed, slow, retry } = useResults(
    text,
    150,
    offered.map((t) => t.type).join(","),
  );
  // The first result is selected as results arrive.
  const [selected, setSelected] = useState({ of: shown, index: 0 });
  const active = selected.of === shown ? selected.index : 0;
  const setActive = (index: (i: number) => number) =>
    setSelected({ of: shown, index: index(active) });

  useEffect(() => field.current?.focus(), []);

  const q = text.trim();
  const groups = (shown ?? []).filter(
    (g) => types.includes(g.type) && g.rows.length > 0,
  );
  const seeAll = searchPageHref(q, types);
  const options = groups.flatMap((g) => g.rows.map((r) => r.href));
  if (options.length) options.push(seeAll);
  const optionId = (i: number) => `${listId}-${i}`;
  const count = (current ?? [])
    .filter((g) => types.includes(g.type))
    .reduce((n, g) => n + g.total, 0);
  // Where each group's rows start in the list of options.
  const starts = groups.map((_, gi) =>
    groups.slice(0, gi).reduce((n, g) => n + g.rows.length, 0),
  );

  useEffect(() => {
    document
      .getElementById(optionId(active))
      ?.scrollIntoView({ block: "nearest" });
  });

  const go = (href: string) => {
    onDone();
    openPage(() => router.push(href));
  };
  const toggle = (type: SearchType) =>
    setTypes((on) =>
      on.includes(type)
        ? on.filter((t) => t !== type)
        : ALL_TYPES.filter((t) => t === type || on.includes(t)),
    );

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      // Up from the first row selects nothing, so Enter opens the Search page.
      setActive((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter" && q && types.length) {
      e.preventDefault();
      go(options[active] ?? seeAll);
    }
  };

  let body: ReactNode;
  if (!types.length) body = <Note>Choose what to search.</Note>;
  else if (!q) {
    body = (
      <p className={cn("p-4 text-fg-muted", SMALL)}>
        Try a name, a group, an event or a page.
      </p>
    );
  } else if (failed) {
    body = (
      <div className="flex flex-col items-center gap-4 p-8 text-fg-muted">
        {!navigator.onLine
          ? "You're offline. Search needs a connection."
          : "Couldn't search right now."}
        <button
          type="button"
          onClick={retry}
          className="min-h-8 rounded-md border border-border-default bg-button-default px-3 text-fg-default hover:bg-control-hover"
        >
          Try again
        </button>
      </div>
    );
  } else if (current && !options.length) {
    const wouldMatch = current.filter(
      (g) => g.type in INCLUDE && !types.includes(g.type) && g.total,
    );
    body = (
      <>
        <Note>No results for &quot;{cut(q)}&quot;.</Note>
        {wouldMatch.map((g) => (
          <p
            key={g.type}
            className={cn("-mt-6 px-4 pb-6 text-center text-fg-muted", SMALL)}
          >
            {g.total === 1
              ? `1 ${INCLUDE[g.type]} matches.`
              : `${g.total} ${INCLUDE[g.type]}s match.`}{" "}
            <button
              type="button"
              onClick={() => toggle(g.type)}
              className="text-link hover:underline"
            >
              Include {INCLUDE[g.type]}s
            </button>
          </p>
        ))}
      </>
    );
  } else if (!options.length) {
    body = slow ? <Skeleton /> : <div className="h-8" />;
  } else {
    body = (
      <ul id={listId} role="listbox" aria-label="Results" className="px-2 pb-2">
        {groups.map((g, gi) => (
          <li key={g.type} role="none">
            <ul role="group" aria-labelledby={`${listId}-${g.type}`}>
              <li
                role="presentation"
                id={`${listId}-${g.type}`}
                className="px-2 pt-3 pb-1 text-xs leading-4.5 font-semibold text-fg-muted first:pt-2 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5"
              >
                {typeLabel(g.type)}
              </li>
              {g.rows.map((row, ri) => {
                const index = starts[gi] + ri;
                return (
                  <Option
                    key={row.key}
                    id={optionId(index)}
                    selected={active === index}
                    onSelect={() => setActive(() => index)}
                    onOpen={() => go(row.href)}
                  >
                    <ResultIcon icon={row.icon} />
                    <ResultWords row={row} match={q} />
                  </Option>
                );
              })}
            </ul>
          </li>
        ))}
        <Option
          id={optionId(options.length - 1)}
          selected={active === options.length - 1}
          onSelect={() => setActive(() => options.length - 1)}
          onOpen={() => go(seeAll)}
          className="mt-1 text-link"
        >
          <Search aria-hidden className="size-4 shrink-0" />
          <span className="truncate">All results</span>
        </Option>
      </ul>
    );
  }

  return (
    <>
      <div className="flex min-h-14 shrink-0 items-center gap-2 pr-2 pl-4 max-md:pl-3 md:border-b md:border-border-default lg:min-h-12">
        <label
          className={cn(
            fieldTap,
            "flex min-w-0 flex-1 items-center gap-2 max-md:h-10 max-md:rounded-md max-md:border max-md:border-border-field max-md:px-3",
          )}
        >
          <Search aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <input
            ref={field}
            type="text"
            role="combobox"
            aria-label="Search"
            aria-expanded={options.length > 0}
            aria-controls={options.length ? listId : undefined}
            aria-activedescendant={
              options[active] ? optionId(active) : undefined
            }
            aria-autocomplete="list"
            autoComplete="off"
            enterKeyHint="search"
            placeholder={
              isWide ? "Search members, groups, events and pages" : "Search"
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            className={cn(
              "min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-muted",
              INPUT,
            )}
          />
        </label>
        <Kbd className="mr-2 hidden lg:block">Esc</Kbd>
        <Dialog.Close
          aria-label="Close"
          className="hidden size-10 items-center justify-center rounded-md text-fg-default hover:bg-control-hover md:flex lg:hidden"
        >
          <X aria-hidden className="size-5" />
        </Dialog.Close>
        <Dialog.Close className="min-h-11 rounded-md px-2 text-fg-default md:hidden">
          Cancel
        </Dialog.Close>
      </div>
      <div
        role="group"
        aria-label="What to search"
        className="flex shrink-0 gap-2 overflow-x-auto px-4 py-3 md:flex-wrap md:py-2"
      >
        {offered.map(({ type, label }) => (
          <TypeChip
            key={type}
            label={label}
            on={types.includes(type)}
            onToggle={() => toggle(type)}
          />
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
      <p aria-live="polite" className="sr-only">
        {current && types.length
          ? count
            ? `${count} result${count === 1 ? "" : "s"}`
            : "No results"
          : ""}
      </p>
      <p
        className={cn(
          "hidden h-9 shrink-0 items-center border-t border-border-default bg-canvas-subtle px-4 text-fg-muted lg:flex lg:rounded-b-lg",
          SMALL,
        )}
      >
        ↑↓ to move · Enter to open · Esc to close
      </p>
    </>
  );
}

function Option({
  id,
  selected,
  onSelect,
  onOpen,
  className,
  children,
}: {
  id: string;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      onMouseMove={onSelect}
      onClick={onOpen}
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 lg:min-h-9",
        selected && "bg-control-hover",
        className,
      )}
    >
      {children}
    </li>
  );
}

/** A skeleton heading and three rows. */
function Skeleton() {
  return (
    <div aria-hidden className="space-y-3 p-4">
      {[24, 60, 50, 70].map((w, i) => (
        <div
          key={i}
          style={{ width: `${w}%` }}
          className="h-3 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none"
        />
      ))}
    </div>
  );
}
