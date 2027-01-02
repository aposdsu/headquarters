"use client";

import { TZDate } from "@date-fns/tz";
import { isSameDay, startOfDay, subDays } from "date-fns";
import { ArrowUp, Bell, Settings } from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { DetailsPanel } from "@/components/ui/details-panel";
import { cn } from "@/lib/utils";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { plural } from "@/lib/counted-words";
import { saved, within15s } from "@/lib/utils";
import type { NotTickable } from "@/server/actions/tasks";
import {
  filterCount,
  NO_FILTERS,
  type NotificationAction,
  type NotificationCategory,
  type NotificationFilters,
  type NotificationItem,
} from "@/server/notifications/model";
import { useBellCount } from "../../_shell/bell";
import { Page } from "../../_shell/page-frame";
import { pressRowButton, readNotifications } from "./actions";
import { FilterPanel, type FilterCounts } from "./filter-panel";
import { NotificationRow } from "./notification-row";
import { openIn, panelTarget } from "./panel-target";

// The notifications page: one endless list, newest first, that marks what it
// shows read while the member is looking, loads older ones as they scroll, and
// takes new ones live.

/** How often the page looks for new ones while it's visible. */
const CHECK_EVERY_MS = 30_000;
/** Coming back fires a visibility and a focus event this close together. */
const SAME_RETURN_MS = 100;
/** A request that hasn't answered by then has failed, so nothing loads forever. */
const TIMEOUT_MS = 15_000;
/** Scrolled less than this far, the top of the list counts as in view. */
const AT_TOP_PX = 120;

type Batch = {
  /** The server's time, so "2h ago" doesn't depend on the device's clock. */
  now: string;
  items: NotificationItem[];
  hasMore: boolean;
  counts: FilterCounts | null;
};

function query(
  filters: NotificationFilters,
  extra: Record<string, string>,
): string {
  const p = new URLSearchParams(extra);
  if (filters.categories.length) p.set("kind", filters.categories.join(","));
  if (filters.needsAction) p.set("needs", "1");
  if (filters.important) p.set("important", "1");
  if (filters.from) p.set("from", filters.from);
  if (filters.to) p.set("to", filters.to);
  return p.toString();
}

async function fetchBatch(url: string, signal?: AbortSignal): Promise<Batch> {
  const response = await fetch(url, {
    signal: AbortSignal.any([
      AbortSignal.timeout(TIMEOUT_MS),
      ...(signal ? [signal] : []),
    ]),
    cache: "no-store",
  });
  if (!response.ok)
    throw new Error(`Notifications answered ${response.status}`);
  return response.json();
}

/** True while the page is on screen and its window has focus. */
function lookingAtPage(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

/** The toast after a row's button worked, where it has one. */
const PRESSED: Partial<Record<NotificationAction, string>> = {
  "accept-spot": "You're signed up.",
  "decline-spot": "Declined. The spot went to the next person.",
};

/** Why "Mark as done" can't work for them anymore. */
const GONE: Record<NotTickable, string> = {
  deleted: "This task was removed.",
  "not-for-you": "This task isn't for you anymore.",
  closed: "This task has closed, so it can't be changed.",
  changed: "This task changed. Open it to see what's left to do.",
};

/** The notification open in the details panel, with its record's page. */
export type OpenNotification = {
  id: string;
  title: string;
  fullPage: string;
  body: ReactNode;
};

export function NotificationsView({
  initial,
  initialCounts,
  categories,
  timeZone,
  today,
  nowIso,
  panel,
}: {
  initial: { items: NotificationItem[]; hasMore: boolean };
  /** Opened by the address on tablet and desktop. */
  panel: OpenNotification | null;
  initialCounts: FilterCounts;
  categories: NotificationCategory[];
  timeZone: string;
  today: string;
  nowIso: string;
}) {
  const { count: bellCount, setCount } = useBellCount();
  const [items, setItems] = useState(initial.items);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [filters, setFilters] = useState<NotificationFilters>(NO_FILTERS);
  const [counts, setCounts] = useState(initialCounts);
  const [now, setNow] = useState(() => new Date(nowIso));
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  // Arrived while the member was scrolled down: held until they ask for them.
  const [held, setHeld] = useState<NotificationItem[]>([]);
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [looking, setLooking] = useState(false);
  const [, startTransition] = useTransition();

  // The latest of each, for the listeners and timers below.
  const state = useRef({ items, held, filters, hasMore });
  useEffect(() => {
    state.current = { items, held, filters, hasMore };
  });
  const markedRead = useRef(new Set<string>());
  // The count the page loaded with still has to be cleared by one visit.
  const unseen = useRef(true);
  const requestId = useRef(0);
  // When the check now on its way began, and whether another was asked for since.
  const checkingSince = useRef<number | null>(null);
  const checkAgain = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);

  // ---- Is the member really looking? ----
  useEffect(() => {
    const update = () => setLooking(lookingAtPage());
    update();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);

  // ---- Marking read: only what the page shows, only while looking ----
  useEffect(() => {
    if (!looking) return;
    const ids = items
      .filter((i) => i.isNew && !markedRead.current.has(i.id))
      .map((i) => i.id)
      .slice(0, 200);
    // A visit with nothing new writes nothing.
    if (ids.length === 0 && !(unseen.current && bellCount > 0)) return;
    for (const id of ids) markedRead.current.add(id);
    const wasUnseen = unseen.current;
    unseen.current = false;
    // The first batch shows only 50; opening the page also clears what was
    // unread further down, as of when the page loaded.
    const upTo =
      wasUnseen && filterCount(state.current.filters) === 0
        ? nowIso
        : undefined;
    void saved(readNotifications({ ids, upTo }), { background: true }).then(
      (ok) => {
        if (ok) {
          // What's held back is still new: the bell keeps counting it.
          setCount(state.current.held.length);
          return;
        }
        for (const id of ids) markedRead.current.delete(id);
        unseen.current = wasUnseen;
      },
    );
  }, [looking, items, bellCount, nowIso, setCount]);

  // ---- New ones arrive live ----
  const checkOnce = useCallback(async () => {
    const { items, held, filters } = state.current;
    const newest = held[0] ?? items[0];
    try {
      const batch = await fetchBatch(
        `/api/notifications?${query(filters, newest ? { after: newest.cursor } : {})}`,
      );
      // The filters may have changed while it was on its way.
      if (state.current.filters !== filters) return;
      setNow(new Date(batch.now));
      const known = new Set(
        [...state.current.items, ...state.current.held].map((i) => i.id),
      );
      const fresh = batch.items.filter((i) => !known.has(i.id));
      if (fresh.length === 0) return;
      const mustHold = window.scrollY > AT_TOP_PX;
      setCount((c) => c + fresh.length);
      if (mustHold) {
        setHeld((h) => [...fresh, ...h]);
      } else {
        setItems((list) => [...fresh, ...list]);
        setArrived((a) => new Set([...a, ...fresh.map((i) => i.id)]));
      }
      setCounts((c) => ({ ...c, total: c.total + fresh.length }));
    } catch {
      // Nothing to show for a missed check: the next one, or coming back to
      // the page, catches up.
    }
  }, [setCount]);

  const checkForNew = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const now = performance.now();
    if (checkingSince.current !== null) {
      // The one on its way may have read the list before the newest arrived.
      if (now - checkingSince.current > SAME_RETURN_MS)
        checkAgain.current = true;
      return;
    }
    checkingSince.current = now;
    do {
      checkAgain.current = false;
      await checkOnce();
    } while (checkAgain.current);
    checkingSince.current = null;
  }, [checkOnce]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
      if (document.visibilityState !== "visible") return;
      void checkForNew();
      timer = setInterval(() => void checkForNew(), CHECK_EVERY_MS);
    };
    const onVisibility = () => start();
    start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
    };
  }, [checkForNew]);

  // ---- Held ones join the list when the member returns to the top ----
  const showHeld = useCallback(() => {
    const { held } = state.current;
    if (held.length === 0) return;
    setHeld([]);
    setItems((list) => [...held, ...list]);
    setArrived((a) => new Set([...a, ...held.map((i) => i.id)]));
  }, []);

  useEffect(() => {
    const onScroll = () => {
      if (window.scrollY <= AT_TOP_PX) showHeld();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [showHeld]);

  // ---- Older ones load before the member reaches the end ----
  const loadMore = useCallback(async () => {
    const { items, filters } = state.current;
    const last = items.at(-1);
    if (!last) return;
    setLoadingMore(true);
    setLoadError(false);
    try {
      const batch = await fetchBatch(
        `/api/notifications?${query(filters, { before: last.cursor })}`,
      );
      if (state.current.filters !== filters) return;
      const known = new Set(state.current.items.map((i) => i.id));
      const older = batch.items.filter((i) => !known.has(i.id));
      setItems((list) => [...list, ...older]);
      setHasMore(batch.hasMore);
      if (older.length > 0) {
        setAnnouncement(
          `Loaded ${plural(older.length, "older notification")}.`,
        );
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loadingMore || loadError || refreshing) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "0px 0px 800px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
    // `items.length` re-observes after each batch, so a sentinel still in view asks again.
  }, [hasMore, loadingMore, loadError, refreshing, loadMore, items.length]);

  // ---- Filters ----
  const applyFilters = useCallback(async (next: NotificationFilters) => {
    const mine = ++requestId.current;
    setFilters(next);
    setRefreshing(true);
    setRefreshError(false);
    try {
      const batch = await fetchBatch(
        `/api/notifications?${query(next, { counts: "1" })}`,
      );
      if (mine !== requestId.current) return;
      setItems(batch.items);
      setHasMore(batch.hasMore);
      setHeld([]);
      setLoadError(false);
      if (batch.counts) setCounts(batch.counts);
      window.scrollTo({ top: 0 });
    } catch {
      if (mine === requestId.current) setRefreshError(true);
    } finally {
      if (mine === requestId.current) setRefreshing(false);
    }
  }, []);

  // ---- A row's button ----
  const press = (item: NotificationItem, action: NotificationAction) => {
    setBusyId(item.id);
    startTransition(async () => {
      const result = await within15s(
        pressRowButton({ id: item.id, action }),
      ).catch(() => null);
      setBusyId(null);
      if (!result?.ok) {
        toast.error("Couldn't do that. Try again.");
        return;
      }
      if (result.data.gone) {
        // The button could never work, so it goes from every notice about it.
        toast.error(GONE[result.data.gone]);
        setItems((list) =>
          list.map((i) =>
            i.id === item.id || (i.href === item.href && !i.actionDone)
              ? { ...i, actions: [] }
              : i,
          ),
        );
        return;
      }
      const said = PRESSED[action];
      if (said) toast.success(said);
      markedRead.current.add(item.id);
      setItems((list) =>
        list.map((i) =>
          i.id === item.id
            ? { ...i, actionDone: action, isNew: false }
            : // Another notice about the same task is done with too.
              action === "mark-done" &&
                item.href !== null &&
                i.href === item.href &&
                i.actions.includes(action)
              ? { ...i, actionDone: action }
              : i,
        ),
      );
    });
  };

  // ---- What to draw ----
  const sections = useMemo(() => {
    const here = new TZDate(now, timeZone);
    // "Earlier this week" is the past seven days, so it never empties out on
    // a Monday.
    const weekStart = startOfDay(subDays(here, 6));
    const groups: { heading: string; items: NotificationItem[] }[] = [];
    for (const item of items) {
      const at = new TZDate(item.createdAt, timeZone);
      const heading = isSameDay(at, here)
        ? "Today"
        : isSameDay(at, subDays(here, 1))
          ? "Yesterday"
          : at >= weekStart
            ? "Earlier this week"
            : "Older";
      const last = groups.at(-1);
      if (last?.heading === heading) last.items.push(item);
      else groups.push({ heading, items: [item] });
    }
    return groups;
  }, [items, now, timeZone]);
  const firstAccept = items.find(
    (i) => i.actions.includes("accept-spot") && !i.actionDone,
  )?.id;
  const filtering = filterCount(filters) > 0;

  const header = (
    <>
      <Link
        href="/settings/notifications"
        className={buttonClass("default", "control", "max-md:hidden")}
      >
        <Settings aria-hidden />
        Notification settings
      </Link>
      <Link
        href="/settings/notifications"
        aria-label="Notification settings"
        className={buttonClass("default", "icon", "md:hidden")}
      >
        <Settings aria-hidden />
      </Link>
    </>
  );

  return (
    <Page title="Notifications" width="list" actions={header}>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {/* The list and its links work without JavaScript; the
          buttons on a row, Filter, newer and older notifications don't, so say
          so (as Search and Settings do). */}
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          The buttons on a notification, Filter and loading more need
          JavaScript. Turn it on in your browser.
        </p>
      </noscript>

      {held.length > 0 && (
        <button
          type="button"
          onClick={() => {
            window.scrollTo({ top: 0 });
            showHeld();
          }}
          className="fixed top-[calc(var(--app-bar)+1rem)] left-1/2 z-20 flex h-8 -translate-x-1/2 items-center gap-1 rounded-full bg-accent-emphasis px-3 text-xs font-semibold text-white shadow-overlay lg:left-[calc(50%+148px)]"
        >
          <ArrowUp aria-hidden className="size-4" />
          {held.length === 1
            ? "1 new notification"
            : `${held.length} new notifications`}
        </button>
      )}

      {items.length === 0 && !refreshing && !filtering && !refreshError ? (
        <EmptyList />
      ) : (
        <section
          aria-label="Notifications"
          aria-busy={loadingMore || refreshing}
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          {/* The first heading and the Filter share a row, which stays while
              nothing matches, so the button never moves. */}
          <div className="flex items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-1">
            {!refreshing && sections[0] && (
              <h2 className={HEADING}>{sections[0].heading}</h2>
            )}
            <div className="ml-auto">
              <FilterPanel
                filters={filters}
                counts={counts}
                categories={categories}
                today={today}
                onChange={(next) => void applyFilters(next)}
              />
            </div>
          </div>
          {refreshError ? (
            <div className="p-4">
              <Flash
                variant="danger"
                action={
                  <Button
                    size="small"
                    onClick={() => void applyFilters(filters)}
                  >
                    Try again
                  </Button>
                }
              >
                Couldn&apos;t load notifications.
              </Flash>
            </div>
          ) : items.length === 0 && !refreshing ? (
            <EmptyList onClear={() => void applyFilters(NO_FILTERS)} />
          ) : (
            <>
              {(refreshing ? [] : sections).map((group, i) => (
                <div key={group.heading}>
                  {i > 0 && (
                    <h2
                      className={cn(
                        HEADING,
                        "border-y border-border-default bg-canvas-subtle px-4 py-2",
                      )}
                    >
                      {group.heading}
                    </h2>
                  )}
                  <ul>
                    {group.items.map((item) => (
                      <NotificationRow
                        key={item.id}
                        item={item}
                        now={now}
                        timeZone={timeZone}
                        primaryAction={item.id === firstAccept}
                        open={item.id === panel?.id}
                        busy={busyId === item.id}
                        arrived={arrived.has(item.id)}
                        onAction={press}
                      />
                    ))}
                  </ul>
                </div>
              ))}
              {(loadingMore || refreshing) && <SkeletonRows />}
              {loadError && (
                <div className="border-t border-border-default p-4">
                  <Flash
                    variant="danger"
                    action={
                      <Button size="small" onClick={() => void loadMore()}>
                        Try again
                      </Button>
                    }
                  >
                    Couldn&apos;t load older notifications.
                  </Flash>
                </div>
              )}
              {!hasMore && !refreshing && items.length > 0 && (
                <p className="border-t border-border-default px-4 py-3 text-center text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5">
                  End of the last 12 months.
                </p>
              )}
            </>
          )}
        </section>
      )}
      <div ref={sentinel} aria-hidden className="h-px" />
      {panel && (
        <NotificationPanel panel={panel} items={items}>
          {panel.body}
        </NotificationPanel>
      )}
    </Page>
  );
}

/** A day heading's words. */
const HEADING =
  "text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";

/**
 * The details panel. Up and Down, and the position, go through only the rows
 * that open in it; the rest go to their pages or aren't links.
 */
function NotificationPanel({
  panel,
  items,
  children,
}: {
  panel: OpenNotification;
  items: NotificationItem[];
  children: ReactNode;
}) {
  const rows = items.filter((i) => panelTarget(i.href));
  const at = rows.findIndex((i) => i.id === panel.id);
  const step = (i: number) => {
    const row = at < 0 ? undefined : rows[i];
    return row ? openIn(row.id) : null;
  };
  return (
    <DetailsPanel
      row={panel.id}
      title={panel.title}
      fullPage={panel.fullPage}
      // One opened by a shared link from further down isn't in the list yet.
      position={at < 0 ? "" : `${at + 1} of ${rows.length}`}
      previous={step(at - 1)}
      next={step(at + 1)}
      close="/notifications"
    >
      {children}
    </DetailsPanel>
  );
}

function EmptyList({
  onClear,
}: {
  /** Set while filters are on, and the box is the list's own. */
  onClear?: () => void;
}) {
  return (
    <section
      className={cn(
        "flex flex-col items-center gap-2 p-8 text-center",
        !onClear && "rounded-md border border-border-default",
      )}
    >
      <Bell aria-hidden className="size-6 text-fg-muted" />
      {onClear ? (
        <>
          <h2 className="text-base leading-6 font-semibold">
            No notifications match these filters.
          </h2>
          <Button className="mt-2" onClick={onClear}>
            Clear filters
          </Button>
        </>
      ) : (
        <>
          <h2 className="text-base leading-6 font-semibold">
            No notifications yet
          </h2>
          <p className="text-fg-muted">
            Updates about events, tasks and payments.
          </p>
        </>
      )}
    </section>
  );
}
