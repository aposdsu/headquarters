"use client";

import { notFound } from "next/navigation";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";

// A save's answer can bring the newest page with it, whenever it also renews
// the sign-in cookie. Shown at once, that would replace what someone typed with
// what another person saved, and take away the reason theirs was refused. So
// the page stays as it was from the moment they save until it worked or they
// ask for the latest, and says so when the newest one differs.

/** Why there's no page to show anymore, for someone who had it open. */
export type Lost = "deleted" | "not-allowed";

type Kept = {
  /** Call before the first thing a save asks the server. */
  keep: () => void;
  /** Call once it worked, or when they ask for the latest. */
  showLatest: () => void;
  /** Shows the latest because they asked for it, in place of what they chose. */
  loadLatest: () => void;
  /** How many times they did, for a form that otherwise keeps their choice. */
  loads: number;
  /** Call once they've deleted it themselves, on the way to another page. */
  leave: () => void;
  /** Whether the notice says why this error refused it. */
  refused: (error: string) => boolean;
  /** How many times the notice was why nothing was saved. */
  refusals: number;
  notice: Lost | "changed" | null;
};

const Context = createContext<Kept>({
  keep: () => {},
  showLatest: () => {},
  loadLatest: () => {},
  loads: 0,
  leave: () => {},
  refused: () => false,
  refusals: 0,
  notice: null,
});

export const useKeptPage = () => use(Context);

const WHY: Record<string, Lost | undefined> = {
  "not-found": "deleted",
  forbidden: "not-allowed",
};

/**
 * Goes around everything the page returns, whichever way it turns out, so it's
 * still there when that changes. `version` differs once what's saved does.
 */
export function KeptPage({
  version = "",
  lost,
  children,
}: {
  version?: string;
  lost?: Lost;
  children?: ReactNode;
}) {
  const [kept, setKept] = useState<{
    page: ReactNode;
    version: string;
    why?: Lost;
    leaving?: true;
  } | null>(null);
  const [refusals, setRefusals] = useState(0);
  const [loads, setLoads] = useState(0);
  // Left and come back to, it's the latest again.
  useEffect(() => () => setKept(null), []);
  const value = useMemo(
    (): Kept => ({
      // Refused twice, it's still the page they first saved from.
      keep: () =>
        setKept((before) => ({
          ...(before ?? { page: children, version }),
          why: undefined,
        })),
      showLatest: () => setKept(null),
      loadLatest: () => {
        setKept(null);
        setLoads((n) => n + 1);
      },
      loads,
      leave: () => setKept((before) => before && { ...before, leaving: true }),
      refused: (error) => {
        const why = WHY[error];
        if (!why) return false;
        setKept((before) => before && { ...before, why });
        setRefusals((n) => n + 1);
        return true;
      },
      refusals,
      notice:
        kept && !kept.leaving
          ? (lost ?? kept.why ?? (version === kept.version ? null : "changed"))
          : null,
    }),
    [children, version, lost, kept, refusals, loads],
  );
  if (!kept && lost === "deleted") notFound();
  return <Context value={value}>{kept ? kept.page : children}</Context>;
}

/** Whether a question is open, or a field with its own error has the focus. */
const saysWhy = () =>
  document.activeElement?.closest(
    '[aria-invalid="true"], [aria-describedby$="-error"]',
  ) ||
  [
    ...document.querySelectorAll(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    ),
    // Pages left a moment ago stay in the document, hidden. Not
    // checkVisibility(), which iPhones before iOS 17.4 don't have.
  ].some((dialog) => dialog.getClientRects().length > 0);

/**
 * What happened to the page while it was kept, at the top of its form. `thing`
 * is what the page edits, as in "This requirement isn't in HQ anymore." A
 * settings page edits nothing that can be deleted, so it has none. `replaces`
 * is false for a form that saves only what was changed on it.
 *
 * On a phone the save button can be far below it, so a refused save moves focus
 * here, unless something nearer already says why: a field, a question, or a
 * toast for a form that `toasts` its refusals. `busy` is whether the form is
 * saving. Left out, as in a question, focus stays where it is.
 */
export function KeptNotice({
  thing,
  replaces = true,
  busy,
  toasts = false,
  reload = false,
  changed = false,
  className = "mb-4",
}: {
  thing?: string;
  replaces?: boolean;
  busy?: boolean;
  toasts?: boolean;
  /**
   * The form already says it has changed and to reload. Saving would be refused
   * again, so "your version replaces theirs" stays away.
   */
  reload?: boolean;
  /** The form itself kept what they chose when the latest page came. */
  changed?: boolean;
  className?: string;
}) {
  const kept = useKeptPage();
  const { loadLatest, refusals } = kept;
  const found = kept.notice ?? (changed ? "changed" : null);
  const notice = reload && found === "changed" ? null : found;
  const flash = useRef<HTMLDivElement>(null);
  const saved = useRef(false);
  const told = useRef(refusals);
  useEffect(() => {
    if (busy) {
      saved.current = true;
      return;
    }
    // "Changed" can arrive a moment after the refusal. Any later, it came from
    // something else, such as a photo's upload, and they may be typing.
    const timer = setTimeout(() => {
      saved.current = false;
    }, 1000);
    return () => clearTimeout(timer);
  }, [busy]);
  useEffect(() => {
    if (busy !== false || !notice) return;
    if (notice !== "changed") {
      if (told.current !== refusals) flash.current?.focus();
      told.current = refusals;
      return;
    }
    // A question opened by the same save is on the page only after this.
    const timer = setTimeout(() => {
      if (saved.current && !toasts && !saysWhy()) flash.current?.focus();
      saved.current = false;
    });
    return () => clearTimeout(timer);
  }, [notice, busy, toasts, refusals]);
  if (!notice || (notice === "deleted" && !thing)) return null;
  const words = {
    changed: `This has changed since you opened it.${replaces ? " If you save, your version replaces theirs." : ""}`,
    deleted: `This ${thing} isn't in HQ anymore.`,
    "not-allowed": "You don't have permission to do that.",
  }[notice];
  return (
    <Flash
      ref={flash}
      tabIndex={-1}
      variant="danger"
      className={className}
      action={
        notice === "changed" && (
          <Button size="small" onClick={loadLatest}>
            Load the latest
          </Button>
        )
      }
    >
      {words}
    </Flash>
  );
}
