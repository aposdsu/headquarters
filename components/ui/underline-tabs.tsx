"use client";

import { ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { Counter } from "./label";

// Underline tabs. Phones scroll the row sideways
// with no scrollbar. Tablets and desktops never scroll it: the tabs that
// don't fit go into a last "More" tab, and the current tab always takes a
// place in the row. Each tab has its counter, unless it counts nothing.

export type Tab<V extends string> = {
  value: V;
  label: string;
  /** Left out for a tab with nothing to count. */
  count?: number;
};

// The ring is on the inner shape, clear of the current tab's line and of the
// row's edge, which cuts off anything outside it on phones.
const tabClass =
  "group relative flex h-12 outline-none! shrink-0 items-center gap-2 px-2 whitespace-nowrap max-md:min-w-11 max-md:justify-center";
const inner =
  "flex h-8 items-center gap-2 rounded-md px-2 -mx-2 hover:bg-control-hover -outline-offset-2 outline-(--focus-ring) group-focus-visible:outline-2";

// Before the scripts run nothing has been measured, so from tablet up the
// styles do it. An unseen copy of the tabs wraps when they don't all fit,
// which makes the box around the row two lines tall. Only then does the row
// show "More", in a second column as wide as the button really is in this
// font, and keep the tabs that fit on the first line of the column beside it.
// The box lies over the page below, so only the row takes clicks.
const EARLY_ROW =
  "md:pointer-events-auto md:grid md:h-12 md:grid-cols-[minmax(0,1fr)_auto] md:gap-0 md:overflow-visible";

// The tabs' own box before the scripts run; afterwards it has none, and the
// tabs sit in the row itself. The 1px under it keeps the current tab's line.
const EARLY_TABS =
  "contents md:col-start-1 md:row-start-1 md:-mb-px md:box-content md:flex md:h-12 md:min-w-0 md:gap-2 md:pb-px md:[@container(min-height:4rem)]:flex-wrap md:[@container(min-height:4rem)]:gap-y-2 md:[@container(min-height:4rem)]:overflow-hidden";

// The tabs wrapped out of sight are also hidden from screen readers: a tab is
// seen only while it's in the row's box. A browser that can't say that leaves
// them clipped.
const EARLY_TAB =
  "md:supports-[animation-timeline:view()]:[@container(min-height:4rem)]:invisible md:supports-[animation-timeline:view()]:[@container(min-height:4rem)]:[animation-name:on-first-line] md:supports-[animation-timeline:view()]:[@container(min-height:4rem)]:[animation-duration:auto] md:supports-[animation-timeline:view()]:[@container(min-height:4rem)]:[animation-timeline:view()]";

// The room is measured with every label in semibold, as the current one is
// written, so here too a label takes that width where not every tab fits.
const EARLY_LABEL =
  "md:[@container(min-height:4rem)]:flex md:[@container(min-height:4rem)]:flex-col md:[@container(min-height:4rem)]:after:invisible md:[@container(min-height:4rem)]:after:h-0 md:[@container(min-height:4rem)]:after:font-semibold md:[@container(min-height:4rem)]:after:content-[attr(data-label)]";

export function UnderlineTabs<V extends string>({
  label,
  tabs,
  value,
  onChange,
  className,
}: {
  label: string;
  tabs: readonly Tab<V>[];
  value: V;
  onChange: (value: V) => void;
  className?: string;
}) {
  const wide = useMedia(TABLET_UP);
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(tabs.length);
  const hydrated = useHydrated();

  // Works out how many tabs fit beside "More" whenever the row's width
  // changes, from an invisible copy of the row at full width.
  useLayoutEffect(() => {
    if (!hydrated || !wide || !row.current || !measure.current) return;
    const el = row.current;
    const copy = measure.current;
    const work = () => {
      const widths = [...copy.children].map(
        (c) => (c as HTMLElement).offsetWidth + 8,
      );
      const more = widths.pop() ?? 0;
      const room = el.clientWidth;
      const total = widths.reduce((a, b) => a + b, 0);
      if (total <= room) return setFit(widths.length);
      let used = more;
      let n = 0;
      while (n < widths.length && used + widths[n] <= room) used += widths[n++];
      setFit(Math.max(1, n));
    };
    work();
    const observer = new ResizeObserver(work);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hydrated, wide, tabs]);

  // On a phone, keeps the current tab in view by scrolling the row itself.
  // Not scrollIntoView: it also scrolls the page, and running it on every
  // render pulled the page back up to the tabs whenever anything below
  // them (a select opening, say) re-rendered the parent.
  useLayoutEffect(() => {
    const el = row.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (wide || !el || !tab) return;
    const room = el.getBoundingClientRect();
    const at = tab.getBoundingClientRect();
    if (at.left < room.left) el.scrollLeft += at.left - room.left;
    else if (at.right > room.right) el.scrollLeft += at.right - room.right;
  }, [wide, value]);

  let shown = tabs as readonly Tab<V>[];
  let hidden: Tab<V>[] = [];
  if (wide && fit < tabs.length) {
    shown = tabs.slice(0, fit);
    hidden = tabs.slice(fit);
    const current = hidden.find((t) => t.value === value);
    if (current) {
      // The current tab takes the row's last place.
      const pushed = shown[shown.length - 1];
      shown = [...shown.slice(0, -1), current];
      hidden = tabs.filter(
        (t) => t === pushed || (t !== current && hidden.includes(t)),
      );
    }
  }

  const keys = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = shown[(i + step + shown.length) % shown.length];
    onChange(next.value);
    requestAnimationFrame(() =>
      row.current
        ?.querySelector<HTMLButtonElement>(`[data-tab="${next.value}"]`)
        ?.focus(),
    );
  };

  return (
    <div className={cn("relative", className)}>
      {/* The same elements before and after the scripts run; only their
          styles change. */}
      <div
        className={
          hydrated
            ? "contents"
            : "md:grid md:h-12 md:auto-rows-max md:content-start"
        }
      >
        <div
          className={
            hydrated
              ? "contents"
              : "min-w-0 md:[container-type:size] md:pointer-events-none md:col-start-1 md:row-start-1"
          }
        >
          <div
            ref={row}
            role="tablist"
            aria-label={label}
            className={cn(
              "flex [scrollbar-width:none] gap-2 overflow-x-auto md:overflow-visible [&::-webkit-scrollbar]:hidden",
              !hydrated && EARLY_ROW,
            )}
          >
            <div className={hydrated ? "contents" : EARLY_TABS}>
              {shown.map((t, i) => {
                const current = t.value === value;
                return (
                  <button
                    key={t.value}
                    type="button"
                    role="tab"
                    data-tab={t.value}
                    aria-selected={current}
                    tabIndex={current ? 0 : -1}
                    onClick={() => onChange(t.value)}
                    onKeyDown={(e) => keys(e, i)}
                    className={cn(
                      tabClass,
                      !hydrated && EARLY_TAB,
                      current &&
                        "font-semibold after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-tab-indicator",
                    )}
                  >
                    <span className={inner}>
                      {hydrated ? (
                        t.label
                      ) : (
                        <span data-label={t.label} className={EARLY_LABEL}>
                          {t.label}
                        </span>
                      )}
                      {t.count !== undefined && <Counter>{t.count}</Counter>}
                    </span>
                  </button>
                );
              })}
            </div>
            {!hydrated && (
              <button
                type="button"
                role="tab"
                aria-selected={false}
                tabIndex={-1}
                className={cn(
                  tabClass,
                  // 8px for the gap after the last tab and 8px to spare, as the
                  // measuring leaves.
                  "hidden md:col-start-2 md:row-start-1 md:ml-4 md:[@container(min-height:4rem)]:flex",
                )}
              >
                <span className={inner}>
                  More
                  <ChevronDown aria-hidden className="size-4" />
                </span>
              </button>
            )}
            {hidden.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className={tabClass}
                  >
                    <span className={inner}>
                      More
                      <ChevronDown aria-hidden className="size-4" />
                    </span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {hidden.map((t) => (
                    <DropdownMenuItem
                      key={t.value}
                      onSelect={() => onChange(t.value)}
                    >
                      <span className="flex-1">{t.label}</span>
                      {t.count !== undefined && <Counter>{t.count}</Counter>}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {wide && (
          // Clipped, so a copy wider than the page never makes the page scroll.
          <div
            aria-hidden
            className={cn(
              "pointer-events-none invisible",
              hydrated
                ? "absolute inset-0 overflow-hidden"
                : "hidden min-w-0 md:col-start-1 md:row-start-1 md:block",
            )}
          >
            <div
              ref={measure}
              className={cn("flex gap-2", hydrated ? "w-max" : "flex-wrap")}
            >
              {tabs.map((t) => (
                <span key={t.value} className={cn(tabClass, "font-semibold")}>
                  {t.label}
                  {t.count !== undefined && <Counter>{t.count}</Counter>}
                </span>
              ))}
              {hydrated ? (
                <span className={tabClass}>
                  More
                  <ChevronDown className="size-4" />
                </span>
              ) : (
                // Takes the last tab's gap, as the measuring does.
                <span className="h-12 w-0" />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
