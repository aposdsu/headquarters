"use client";

import { isSignedOut, reportSignedOut } from "@/lib/signed-out";
import { useCallback, useEffect, useRef, useState } from "react";

/** How long after the last change a draft saves by itself. */
const PAUSE = 2_000;
const RETRY = 10_000;
/** The most a browser sends for a page that's gone, less room for the headers. */
const KEEPALIVE_MAX = 60_000;

export type DraftSave = {
  /** When the draft was last saved; null until it first is. */
  savedAt: string | null;
  now: "idle" | "saving" | "retrying" | "offline" | "refused";
};

type Answer = { ok: true; data: { saved: boolean; savedAt?: string } };

/**
 * Keeps a new event's form saved as a draft: after a pause, and as the member
 * leaves. Nothing is saved until something has changed (`enabled`). A save
 * that can't reach the server is tried again until it does; one the server
 * refuses waits for the next change.
 */
export function useEventDraft(
  id: string,
  /** The form as JSON; saved whenever it differs from what was last saved. */
  snapshot: string,
  enabled: boolean,
  startSavedAt: string | null,
) {
  const [state, setState] = useState<DraftSave>({
    savedAt: startSavedAt,
    now: "idle",
  });
  const latest = useRef(snapshot);
  const kept = useRef<string | null>(startSavedAt ? snapshot : null);
  const [savedSnap, setSavedSnap] = useState<string | null>(
    startSavedAt ? snapshot : null,
  );
  const [online, setOnline] = useState(true);
  /** What the server last confirmed, for the browser's own question. */
  const confirmed = useRef<string | null>(startSavedAt ? snapshot : null);
  /** The session ended: the page's own signed-out handling keeps the form. */
  const [gone, setGone] = useState(false);
  /** Backed out of saving: the draft is made into an event or discarded. */
  const [halted, setHalted] = useState(false);
  const on = useRef(enabled);
  /** Stopped for good: the draft was made into an event or is being discarded. */
  const stopped = useRef(false);
  const flight = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    latest.current = snapshot;
    on.current = enabled && !stopped.current;
  });

  const send = useCallback(
    async (fields: string, leaving: boolean) => {
      const body = `{"id":"${id}","form":${fields}}`;
      return fetch("/api/events/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: leaving && new Blob([body]).size < KEEPALIVE_MAX,
        signal: AbortSignal.timeout(15_000),
      })
        .then((r) =>
          r.ok ? (r.json() as Promise<Answer | { ok: false }>) : null,
        )
        .catch(() => null);
    },
    [id],
  );

  const saveNow = useCallback(async () => {
    await flight.current;
    const fields = latest.current;
    if (!on.current || fields === kept.current) return;
    setState((s) => ({ ...s, now: "saving" }));
    const sending = send(fields, false);
    flight.current = sending;
    const answer = await sending;
    if (isSignedOut(answer)) {
      // Nothing is saved for someone signed out, and nothing keeps trying.
      stopped.current = true;
      on.current = false;
      setGone(true);
      setState((s) => ({ ...s, now: "idle" }));
      reportSignedOut("save");
      return;
    }
    if (answer?.ok) {
      // The event was made meanwhile: there's no draft to keep.
      if (answer.data.saved) {
        kept.current = fields;
        setSavedSnap(fields);
        confirmed.current = fields;
        setState({ savedAt: answer.data.savedAt!, now: "idle" });
      } else {
        stopped.current = true;
        on.current = false;
        setState((s) => ({ ...s, now: "idle" }));
      }
      return;
    }
    setState((s) => ({
      ...s,
      now: answer ? "refused" : navigator.onLine ? "retrying" : "offline",
    }));
  }, [send]);

  useEffect(() => {
    if (!enabled || snapshot === kept.current) return;
    const timer = window.setTimeout(() => void saveNow(), PAUSE);
    return () => window.clearTimeout(timer);
  }, [snapshot, enabled, saveNow]);

  const { now } = state;
  useEffect(() => {
    if (now !== "retrying" && now !== "offline") return;
    const retry = window.setInterval(() => void saveNow(), RETRY);
    const back = () => void saveNow();
    window.addEventListener("online", back);
    return () => {
      window.clearInterval(retry);
      window.removeEventListener("online", back);
    };
  }, [now, saveNow]);

  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);

  useEffect(() => {
    // The page may be gone before an answer, so nothing waits for one.
    const leave = () => {
      const fields = latest.current;
      if (!on.current || fields === kept.current) return;
      kept.current = fields;
      void send(fields, true);
    };
    // Closing the tab asks while what's typed isn't confirmed saved yet, though
    // the save it sends here usually gets there.
    const ask = (e: BeforeUnloadEvent) => {
      if (on.current && latest.current !== confirmed.current)
        e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("beforeunload", ask);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("beforeunload", ask);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [send]);

  return {
    state,
    /**
     * Whether what's typed hasn't reached the server and the page can't say
     * when it will: leaving then loses it.
     */
    atRisk:
      !gone &&
      !halted &&
      enabled &&
      (now === "retrying" ||
        now === "offline" ||
        now === "refused" ||
        (!online && snapshot !== savedSnap)),
    /** Nothing more is saved, and a save already sent is waited for. */
    stop: async () => {
      stopped.current = true;
      on.current = false;
      setHalted(true);
      await flight.current;
    },
    /** Saving goes on, after a `stop` the member backed out of. */
    resume: () => {
      stopped.current = false;
      on.current = enabled;
      setHalted(false);
    },
  };
}
