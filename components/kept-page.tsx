"use client";

import { notFound } from "next/navigation";
import {
  createContext,
  use,
  useEffect,
  useMemo,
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
  /** Call once they've deleted it themselves, on the way to another page. */
  leave: () => void;
  /** Whether the notice says why this error refused it. */
  refused: (error: string) => boolean;
  notice: Lost | "changed" | null;
};

const Context = createContext<Kept>({
  keep: () => {},
  showLatest: () => {},
  leave: () => {},
  refused: () => false,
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
      leave: () => setKept((before) => before && { ...before, leaving: true }),
      refused: (error) => {
        const why = WHY[error];
        if (why) setKept((before) => before && { ...before, why });
        return why !== undefined;
      },
      notice:
        kept && !kept.leaving
          ? (lost ?? kept.why ?? (version === kept.version ? null : "changed"))
          : null,
    }),
    [children, version, lost, kept],
  );
  if (!kept && lost === "deleted") notFound();
  return <Context value={value}>{kept ? kept.page : children}</Context>;
}

/**
 * What happened to the page while it was kept, at the top of its form. `thing`
 * is what the page edits, as in "This requirement isn't in HQ anymore." A
 * settings page edits nothing that can be deleted, so it has none. `replaces`
 * is false for a form that saves only what was changed on it.
 */
export function KeptNotice({
  thing,
  replaces = true,
  className = "mb-4",
}: {
  thing?: string;
  replaces?: boolean;
  className?: string;
}) {
  const { notice, showLatest } = useKeptPage();
  if (!notice || (notice === "deleted" && !thing)) return null;
  const words = {
    // Placeholder copy for the second sentence, not yet worded by the designer.
    changed: `This has changed since you opened it.${replaces ? " If you save, your version replaces theirs." : ""}`,
    deleted: `This ${thing} isn't in HQ anymore.`,
    "not-allowed": "You don't have permission to do that.",
  }[notice];
  return (
    <Flash
      variant="danger"
      className={className}
      action={
        notice === "changed" && (
          <Button size="small" onClick={showLatest}>
            Load the latest
          </Button>
        )
      }
    >
      {words}
    </Flash>
  );
}
