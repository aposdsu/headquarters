"use client";

import { useCallback, useEffect, useState } from "react";

const stepInAddress = () =>
  Number(/^#step-(\d+)$/.exec(window.location.hash)?.[1]) || 1;

/**
 * The step of a page whose steps work on one chosen file, and how to move on
 * to the next. Each step has its own address, so the browser's Back works.
 *
 * The step is in the hash, which the server never sees. In the query, Next's
 * router would take each step for a different page from the one it holds: an
 * action that renews the session's cookie makes it fetch the page again, and
 * pressing Back meanwhile would reload the document and lose the file.
 */
export function useSteps(path: string) {
  const [step, setStep] = useState(1);
  useEffect(() => {
    // A reload on a later step lands on step 1: the file is gone.
    if (window.location.hash) window.history.replaceState(null, "", path);
    // The step comes from the address, not the history entry's own data:
    // Next's router rewrites that data whenever it finishes a navigation, so
    // an entry can lose it and Back would land on step 1.
    const back = () => setStep(stepInAddress());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [path]);
  const go = useCallback(
    (next: number) => {
      window.history.pushState(
        null,
        "",
        next === 1 ? path : `${path}#step-${next}`,
      );
      setStep(next);
      requestAnimationFrame(() =>
        document.getElementById("page-title")?.focus(),
      );
    },
    [path],
  );
  return [step, go] as const;
}
