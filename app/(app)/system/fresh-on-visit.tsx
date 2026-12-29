"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ServiceSlug } from "@/server/services/list";
import type { Read } from "@/server/services/reading";

// The pages that show how the services are doing read them when they open,
// again when someone comes back to the tab after more than a minute away, and
// on Refresh. Never on a timer: a page left open all day would use up the
// limits it shows. The server doesn't ask a service that answered in the last
// 30 seconds again, except for Refresh.

/** Away from the tab longer than this, and coming back reads again. */
export const AWAY_MS = 60_000;

/** Calls `read` when someone comes back to the tab after more than a minute. */
export function useReadOnReturn(read: () => void) {
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  useEffect(() => {
    let hiddenAt: number | null = null;
    const changed = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = performance.now();
        return;
      }
      const away = hiddenAt === null ? 0 : performance.now() - hiddenAt;
      hiddenAt = null;
      if (away > AWAY_MS) latest.current();
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
}

/** Asks the server for one service: kept from moments ago, or read now. */
export async function askService(
  service: ServiceSlug,
  refresh: boolean,
): Promise<Read> {
  try {
    const response = await fetch("/api/system-services", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service, refresh }),
    });
    if (!response.ok) throw new Error(`${response.status}`);
    return (await response.json()) as Read;
  } catch {
    return {
      slug: service,
      at: new Date(performance.timeOrigin + performance.now()).toISOString(),
      reading: { kind: "no-answer" },
    };
  }
}

/**
 * The services a page shows, each replaced as it answers: the last answers
 * at once, then each as it comes, so nothing goes blank or waits for the
 * slowest. `checking` holds the ones still being read.
 */
export function useServiceReadings(
  services: readonly ServiceSlug[],
  last: Partial<Record<ServiceSlug, Read>>,
) {
  const [reads, setReads] = useState(last);
  const [checking, setChecking] = useState<ReadonlySet<ServiceSlug>>(
    () => new Set(services),
  );
  const key = services.join(",");

  // Asks without marking the services first: on opening, `checking` already
  // starts with every one of them.
  const ask = useCallback(
    (refresh: boolean, only?: readonly ServiceSlug[]) => {
      const asked = only ?? (key.split(",").filter(Boolean) as ServiceSlug[]);
      for (const service of asked) {
        void askService(service, refresh).then((answer) => {
          setReads((was) => ({ ...was, [service]: answer }));
          setChecking((was) => {
            const now = new Set(was);
            now.delete(service);
            return now;
          });
        });
      }
    },
    [key],
  );

  const read = (refresh: boolean, only?: readonly ServiceSlug[]) => {
    const asked = only ?? services;
    setChecking((was) => new Set([...was, ...asked]));
    ask(refresh, asked);
  };

  useEffect(() => ask(false), [ask]);
  useReadOnReturn(() => read(false));

  return {
    reads,
    checking,
    refresh: () => read(true),
    tryAgain: (service: ServiceSlug) => read(true, [service]),
  };
}

/**
 * For a page whose numbers come with the page itself, such as System:
 * coming back after more than a minute shows it again, and Refresh first asks
 * `refreshServices` (each service it shows, past the 30 seconds) then shows it.
 */
export function useFreshPage(refreshServices?: readonly ServiceSlug[]) {
  const router = useRouter();
  const [checking, start] = useTransition();
  useReadOnReturn(() => start(() => router.refresh()));
  return {
    checking,
    refresh: () =>
      start(async () => {
        await Promise.all(
          (refreshServices ?? []).map((s) => askService(s, true)),
        );
        router.refresh();
      }),
  };
}

/** The page header's Refresh: the icon alone on phones. */
export function RefreshButton({
  busy,
  onClick,
}: {
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <>
      <Button
        type="button"
        className="hidden md:inline-flex"
        disabled={busy}
        onClick={onClick}
      >
        <RotateCcw aria-hidden />
        {busy ? "Refreshing…" : "Refresh"}
      </Button>
      <Button
        type="button"
        variant="invisible"
        size="icon"
        className="md:hidden"
        aria-label="Refresh"
        disabled={busy}
        onClick={onClick}
      >
        <RotateCcw aria-hidden />
      </Button>
    </>
  );
}
