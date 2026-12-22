"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BlogFields } from "@/lib/blog";

/** How long after the last change a draft saves by itself. */
const PAUSE = 2_000;
const RETRY = 10_000;
/** The most a browser sends for a page that's gone, less room for the headers. */
const KEEPALIVE_MAX = 60_000;

type Result =
  { ok: true; data: { savedAt: string } } | { ok: false; error: string };

export type SaveState = {
  /** When the draft was last saved; null for a post that never was. */
  savedAt: string | null;
  now: "idle" | "saving" | "retrying" | "refused";
};

/**
 * Keeps a post's fields saved: after a pause, and as the member leaves. A save
 * that can't reach the server is tried again until it does; one the server
 * refuses waits for the next change.
 */
export function useAutosave(
  id: string,
  start: BlogFields,
  startSavedAt: string | null,
) {
  const router = useRouter();
  const [state, setState] = useState<SaveState>({
    savedAt: startSavedAt,
    now: "idle",
  });
  const latest = useRef(start);
  const kept = useRef(startSavedAt ? JSON.stringify(start) : null);
  const untouched = useRef(JSON.stringify(start));
  const timer = useRef<number>(undefined);
  const flight = useRef<Promise<unknown>>(Promise.resolve());

  const saveNow = useCallback(
    async (always = false): Promise<boolean> => {
      window.clearTimeout(timer.current);
      await flight.current;
      const fields = JSON.stringify(latest.current);
      if (fields === kept.current) return true;
      // A new post isn't made until something is written in it.
      if (!always && !kept.current && fields === untouched.current) return true;
      setState((s) => ({ ...s, now: "saving" }));
      const request = fetch("/api/blog/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: `{"id":"${id}","fields":${fields}}`,
        signal: AbortSignal.timeout(15_000),
      }).then((r) => {
        if (!r.ok) throw new Error(`Saving answered ${r.status}.`);
        return r.json() as Promise<Result>;
      });
      flight.current = request.catch(() => {});
      try {
        const result = await request;
        if (!result.ok) {
          setState((s) => ({ ...s, now: "refused" }));
          return false;
        }
        kept.current = fields;
        setState({ savedAt: result.data.savedAt, now: "idle" });
        return true;
      } catch {
        setState((s) => ({ ...s, now: "retrying" }));
        return false;
      }
    },
    [id],
  );

  const { now } = state;
  useEffect(() => {
    if (now !== "retrying") return;
    const retry = window.setInterval(() => void saveNow(), RETRY);
    return () => window.clearInterval(retry);
  }, [now, saveNow]);

  useEffect(() => {
    // The page may be gone before an answer, so nothing waits for one.
    // ponytail: a post over 60 KB is sent without keepalive, which the browser may drop; its last pause's save stands.
    const leave = async () => {
      window.clearTimeout(timer.current);
      const fields = JSON.stringify(latest.current);
      if (fields === (kept.current ?? untouched.current)) return false;
      kept.current = fields;
      const body = `{"id":"${id}","fields":${fields}}`;
      await fetch("/api/blog/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: new Blob([body]).size < KEEPALIVE_MAX,
      }).catch(() => {});
      return true;
    };
    // Where saves can't skip the service worker, one sent at `pagehide` is lost
    // and one sent at `beforeunload` isn't. Phones may only send `pagehide`.
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
      // Still in HQ: the page now showing may have been read before this save.
      void leave().then((sent) => sent && router.refresh());
    };
  }, [id, router]);

  return {
    state,
    /** Something changed: it saves once the member pauses. */
    changed: (fields: BlogFields) => {
      latest.current = fields;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void saveNow(), PAUSE);
    },
    saveNow,
    /** The server has these fields already, or no longer wants them. */
    settled: (fields: BlogFields, savedAt?: string) => {
      window.clearTimeout(timer.current);
      latest.current = fields;
      kept.current = JSON.stringify(fields);
      if (savedAt) setState({ savedAt, now: "idle" });
    },
  };
}
