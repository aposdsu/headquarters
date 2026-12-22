"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BlogFields } from "@/lib/blog";
import {
  dropNewPost,
  keepNewPost,
  keepWords,
  readWords,
  wordsLanded,
  type Base,
} from "@/lib/blog-words";
import { isSignedOut, reportSignedOut } from "@/lib/signed-out";
import type { EditorPost } from "@/server/blog/read";

/** How long after the last change a draft saves by itself. */
const PAUSE = 2_000;
const RETRY = 10_000;
/** The most a browser sends for a page that's gone, less room for the headers. */
const KEEPALIVE_MAX = 60_000;
/** The most unanswered saves the server compares. */
const SAVES_MAX = 50;

/** The copy the server kept instead of a save based on an older one. */
export type Newer = Pick<EditorPost, "fields" | "images" | "savedAt">;
type Result =
  | { ok: true; data: { newer: false; savedAt: string } }
  | { ok: true; data: { newer: true }; post: Newer | null }
  | { ok: false; error: string };
/** "newer": the editor has switched to a copy saved somewhere else. */
type Outcome = "saved" | "failed" | "newer";

export type SaveState = {
  /** When the draft was last saved; null for a post that never was. */
  savedAt: string | null;
  now: "idle" | "saving" | "retrying" | "refused";
};

/**
 * Keeps a post's fields saved: after a pause, and as the member leaves. A save
 * that can't reach the server is tried again until it does; one the server
 * refuses waits for the next change. When the post was changed somewhere else,
 * the server keeps that copy and `onNewer` shows it.
 */
export function useAutosave(
  member: string,
  id: string,
  start: BlogFields,
  startSavedAt: string | null,
  onNewer: (post: Newer) => void,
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
  /** Saves sent since then without an answer: any of them may have landed. */
  const unanswered = useRef<{ id: string; fields: string }[]>([]);
  const showNewer = useRef(onNewer);
  useEffect(() => {
    showNewer.current = onNewer;
  });

  const base = useCallback(
    (): Base => ({
      savedAt: confirmed.current,
      saves: unanswered.current.slice(-SAVES_MAX).map((save) => save.id),
    }),
    [],
  );

  /** Shows what the server has: `fields`, saved at `savedAt`. */
  const adopt = useCallback(
    (fields: BlogFields, savedAt: string, refused = false) => {
      window.clearTimeout(timer.current);
      latest.current = fields;
      kept.current = JSON.stringify(fields);
      confirmed.current = savedAt;
      unanswered.current = [];
      keepWords(member, id, {
        fields,
        landed: savedAt,
        base: { savedAt, saves: [] },
        saveId: "",
        refused,
      });
      setState({ savedAt, now: "idle" });
    },
    [member, id],
  );

  /** Sends the fields once. The same fields sent again are the same save. */
  const send = useCallback(
    async (fields: string, leaving: boolean): Promise<Result | null> => {
      const last = unanswered.current.at(-1);
      const saveId = last?.fields === fields ? last.id : crypto.randomUUID();
      if (saveId !== last?.id) unanswered.current.push({ id: saveId, fields });
      const from = base();
      const words = JSON.parse(fields) as BlogFields;
      if (leaving) {
        keepWords(member, id, {
          fields: words,
          landed: null,
          base: from,
          saveId,
        });
      }
      const body = `{"id":"${id}","saveId":"${saveId}","base":${JSON.stringify(from)},"fields":${fields}}`;
      const result = await fetch("/api/blog/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        // ponytail: a post over 60 KB is sent without keepalive, which the browser may drop; its last pause's save stands.
        keepalive: leaving && new Blob([body]).size < KEEPALIVE_MAX,
        signal: AbortSignal.timeout(15_000),
      })
        .then((r) => (r.ok ? (r.json() as Promise<Result>) : null))
        .catch(() => null);
      if (result?.ok && !result.data.newer) {
        const { savedAt } = result.data;
        // Those sent before this one are settled too; a later one isn't.
        const at = unanswered.current.findIndex((save) => save.id === saveId);
        unanswered.current.splice(0, at + 1);
        if (!confirmed.current || confirmed.current < savedAt) {
          confirmed.current = savedAt;
          setState({ savedAt, now: "idle" });
        }
        dropNewPost(member, id);
        wordsLanded(member, id, {
          fields: words,
          landed: savedAt,
          base: from,
          saveId,
        });
      }
      if (!startSavedAt && isSignedOut(result)) keepNewPost(member, id);
      return result;
    },
    [base, id, member, startSavedAt],
  );

  /** Saves the fields, or switches to the newer copy the server has. */
  const save = useCallback(
    async (
      first: string,
      leaving = false,
    ): Promise<Outcome | "refused" | "signed-out"> => {
      let fields = first;
      for (;;) {
        const sent = unanswered.current.length;
        const result = await send(fields, leaving);
        if (!result) return "failed";
        if (!result.ok) return isSignedOut(result) ? "signed-out" : "refused";
        if (!("post" in result)) return "saved";
        const newer = result.post;
        if (!newer) return "refused";
        // A save sent on leaving, after this one, may have landed first.
        if (!leaving && unanswered.current.length > sent + 1) {
          await flight.current;
        }
        if (confirmed.current && confirmed.current >= newer.savedAt) {
          return "saved";
        }
        // What was typed meanwhile is kept beside the newer copy too.
        const typed = JSON.stringify(latest.current);
        if (typed !== fields) {
          fields = typed;
          continue;
        }
        const same = JSON.stringify(newer.fields) === fields;
        adopt(newer.fields, newer.savedAt, leaving && !same);
        if (same) return "saved";
        showNewer.current(newer);
        return "newer";
      }
    },
    [adopt, send],
  );

  const saveNow = useCallback(
    async (always = false): Promise<Outcome> => {
      window.clearTimeout(timer.current);
      await flight.current;
      const fields = JSON.stringify(latest.current);
      if (fields === kept.current) {
        setState((s) => (s.now === "idle" ? s : { ...s, now: "idle" }));
        return "saved";
      }
      // A new post isn't made until something is written in it.
      if (!always && !kept.current && fields === untouched.current) {
        return "saved";
      }
      setState((s) => ({ ...s, now: "saving" }));
      const sent = save(fields);
      flight.current = sent;
      const outcome = await sent;
      if (outcome === "newer") return "newer";
      if (outcome === "saved") {
        // Unless a later save, sent on leaving, has set it since.
        if (flight.current === sent) kept.current = fields;
        setState((s) => (s.now === "saving" ? { ...s, now: "idle" } : s));
        return "saved";
      }
      setState((s) => ({
        ...s,
        now: outcome === "failed" ? "retrying" : "refused",
      }));
      // Only for a save the member asked for: one after a pause just says so.
      if (always && outcome === "signed-out") reportSignedOut();
      return "failed";
    },
    [save],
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
    const leave = () => {
      window.clearTimeout(timer.current);
      const fields = JSON.stringify(latest.current);
      const before = kept.current;
      if (fields === (before ?? untouched.current)) return;
      kept.current = fields;
      const sent = save(fields, true).then((outcome) => {
        if (outcome === "saved" || outcome === "newer") return;
        // Unless something else was saved meanwhile.
        if (kept.current === fields) kept.current = before;
        setState((s) => ({
          ...s,
          now: outcome === "failed" ? "retrying" : "refused",
        }));
      });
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
  }, [save, router]);

  return {
    state,
    base,
    saveNow,
    /** Something changed: it saves once the member pauses. */
    changed: (fields: BlogFields) => {
      latest.current = fields;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void saveNow(), PAUSE);
    },
    /**
     * This tab's words, when the editor opened on others, and whether a save
     * sent on leaving was refused since.
     */
    takeBack: useCallback(() => {
      const words = readWords(member, id);
      if (!words) return null;
      if (words.landed) {
        const { refused = false } = words;
        if (refused) keepWords(member, id, { ...words, refused: false });
        const older = !confirmed.current || confirmed.current < words.landed;
        if (older) adopt(words.fields, words.landed);
        return { fields: older ? words.fields : null, refused };
      }
      const fields = JSON.stringify(words.fields);
      if (fields === JSON.stringify(latest.current)) {
        // The page has them already, unless this editor is still sending them.
        if (
          confirmed.current &&
          fields === kept.current &&
          unanswered.current.length === 0
        ) {
          adopt(latest.current, confirmed.current);
        }
        return null;
      }
      // Sent as they were, so the server can tell whether it has newer ones.
      confirmed.current = words.base.savedAt;
      setState((s) => ({ ...s, savedAt: words.base.savedAt }));
      unanswered.current = [
        ...words.base.saves
          .filter((save) => save !== words.saveId)
          .map((save) => ({ id: save, fields: "" })),
        { id: words.saveId, fields },
      ];
      latest.current = words.fields;
      kept.current = null;
      void saveNow();
      return { fields: words.fields, refused: false };
    }, [id, member, adopt, saveNow]),
    adopt,
    /**
     * The server has these fields already, or no longer wants them. Returns
     * what to do if it does after all.
     */
    settled: (fields: BlogFields) => {
      window.clearTimeout(timer.current);
      const before = kept.current;
      latest.current = fields;
      kept.current = JSON.stringify(fields);
      return () => {
        kept.current = before;
        void saveNow();
      };
    },
  };
}
