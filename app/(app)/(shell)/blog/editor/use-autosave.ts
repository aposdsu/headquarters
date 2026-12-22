"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BlogFields } from "@/lib/blog";
import { keepWords, newerWords, wordsLanded } from "@/lib/blog-words";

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
  member: string,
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
  /** The last save the server confirmed. */
  const confirmed = useRef(startSavedAt);
  const typedAt = useRef(0);
  /** Fields sent since then without an answer: any of them may have landed. */
  const unanswered = useRef<string[]>([]);

  const saveNow = useCallback(
    async (always = false): Promise<boolean> => {
      window.clearTimeout(timer.current);
      await flight.current;
      const fields = JSON.stringify(latest.current);
      if (fields === kept.current) {
        setState((s) => (s.now === "idle" ? s : { ...s, now: "idle" }));
        return true;
      }
      // A new post isn't made until something is written in it.
      if (!always && !kept.current && fields === untouched.current) return true;
      setState((s) => ({ ...s, now: "saving" }));
      const typed = typedAt.current;
      unanswered.current.push(fields);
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
        confirmed.current = result.data.savedAt;
        unanswered.current = [];
        wordsLanded(member, id, {
          fields: JSON.parse(fields) as BlogFields,
          typedAt: typed,
          landed: result.data.savedAt,
        });
        setState({ savedAt: result.data.savedAt, now: "idle" });
        return true;
      } catch {
        setState((s) => ({ ...s, now: "retrying" }));
        return false;
      }
    },
    [id, member],
  );

  const { now } = state;
  useEffect(() => {
    if (now !== "retrying") return;
    const retry = window.setInterval(() => void saveNow(), RETRY);
    return () => window.clearInterval(retry);
  }, [now, saveNow]);

  useEffect(() => {
    // The page may be gone before an answer, so nothing waits for one. If it's
    // still here and the save failed, the words count as unsaved again.
    // ponytail: a post over 60 KB is sent without keepalive, which the browser may drop; its last pause's save stands.
    const send = async (fields: string, before: string | null) => {
      const typed = typedAt.current;
      const body = `{"id":"${id}","fields":${fields}}`;
      const result = await fetch("/api/blog/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: new Blob([body]).size < KEEPALIVE_MAX,
        signal: AbortSignal.timeout(15_000),
      })
        .then((r) => (r.ok ? (r.json() as Promise<Result>) : null))
        .catch(() => null);
      if (result?.ok) {
        confirmed.current = result.data.savedAt;
        unanswered.current = [];
        wordsLanded(member, id, {
          fields: JSON.parse(fields) as BlogFields,
          typedAt: typed,
          landed: result.data.savedAt,
        });
        setState({ savedAt: result.data.savedAt, now: "idle" });
      } else {
        // Unless something else was saved meanwhile.
        if (kept.current === fields) kept.current = before;
        setState((s) => ({ ...s, now: result ? "refused" : "retrying" }));
      }
    };
    const leave = () => {
      window.clearTimeout(timer.current);
      const fields = JSON.stringify(latest.current);
      const before = kept.current;
      if (fields === (before ?? untouched.current)) return;
      kept.current = fields;
      keepWords(member, id, {
        fields: latest.current,
        typedAt: typedAt.current,
        landed: null,
        after: confirmed.current,
        late: unanswered.current.some((sent) => sent !== fields),
      });
      unanswered.current.push(fields);
      const sent = send(fields, before);
      flight.current = sent;
      return sent;
    };
    // Where saves can't skip the service worker, one sent at `pagehide` is lost
    // and one sent at `beforeunload` isn't. Phones may only send `pagehide`.
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
      // Still in HQ: Your drafts may have been read before this save.
      void leave()?.then(() => {
        const { pathname, search } = window.location;
        const tab = new URLSearchParams(search).get("tab");
        if (pathname === "/blog" && tab === "drafts") router.refresh();
      });
    };
  }, [id, member, router]);

  /** Something changed: it saves once the member pauses. */
  const changed = useCallback(
    (fields: BlogFields, typed = Date.now()) => {
      typedAt.current = typed;
      latest.current = fields;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void saveNow(), PAUSE);
    },
    [saveNow],
  );

  return {
    state,
    changed,
    saveNow,
    /** This tab's words when they're newer than the editor's. */
    takeBack: useCallback(() => {
      const words =
        confirmed.current && newerWords(member, id, confirmed.current);
      if (!words) return null;
      const fields = JSON.stringify(words.fields);
      if (fields === JSON.stringify(latest.current)) return null;
      if (words.landed) {
        window.clearTimeout(timer.current);
        latest.current = words.fields;
        typedAt.current = words.typedAt;
        kept.current = fields;
        confirmed.current = words.landed;
        unanswered.current = [];
        setState({ savedAt: words.landed, now: "idle" });
      } else {
        // They were sent on leaving, and maybe others before them.
        unanswered.current.push(fields, ...(words.late ? [""] : []));
        changed(words.fields, words.typedAt);
      }
      return words.fields;
    }, [id, member, changed]),
    /** The server has these fields already, or no longer wants them. */
    settled: (fields: BlogFields, savedAt?: string) => {
      window.clearTimeout(timer.current);
      latest.current = fields;
      kept.current = JSON.stringify(fields);
      typedAt.current = Date.now();
      if (savedAt) confirmed.current = savedAt;
      if (confirmed.current) {
        wordsLanded(member, id, {
          fields,
          typedAt: typedAt.current,
          landed: confirmed.current,
        });
      }
      if (savedAt) setState({ savedAt, now: "idle" });
    },
  };
}
