"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

const stepInAddress = () =>
  Number(/^#step-(\d+)$/.exec(window.location.hash)?.[1]) || 1;

const addressOf = (path: string, step: number) =>
  step === 1 ? path : `${path}#step-${step}`;

/**
 * The step of a page whose steps work on one chosen file, and how to move on
 * to the next. Each step has its own address, so the browser's Back works.
 *
 * The step is in the hash, which the server never sees. In the query, Next's
 * router would take each step for a different page from the one it holds: an
 * action that renews the session's cookie makes it fetch the page again, and
 * pressing Back meanwhile would reload the document and lose the file.
 *
 * `hasStep` says whether a step after the first has anything to show. The
 * browser still remembers the addresses of steps whose file is gone, after a
 * reload or once the file is used, so Back or Forward to one of those lands on
 * the nearest earlier step that has something. `onBack` runs when either
 * button is used.
 */
export function useSteps(
  path: string,
  hasStep: (step: number) => boolean,
  onBack?: () => void,
) {
  const [step, setStep] = useState(1);
  // An action that renews the session's cookie also makes Next's router take
  // up the page's address again. When that lands just after `go`, the router
  // adds an entry of its own, and the step has two in a row. Back from the
  // newer one would seem to do nothing, so it goes on past the older one. This
  // says whether the entry showing would be the newer of such a pair.
  const onNewer = useRef(false);
  // The step comes from the address, not the history entry's own data:
  // Next's router rewrites that data whenever it finishes a navigation, so
  // an entry can lose it and Back would land on step 1.
  const land = useEffectEvent(() => {
    const asked = stepInAddress();
    if (asked > 1 && asked === step && hasStep(asked)) {
      const wentBack = onNewer.current;
      onNewer.current = !wentBack;
      if (wentBack) window.history.back();
      return;
    }
    let next = asked;
    while (next > 1 && !hasStep(next)) next--;
    if (next !== asked) {
      window.history.replaceState(null, "", addressOf(path, next));
    }
    onNewer.current = next < step;
    setStep(next);
    onBack?.();
  });
  useEffect(() => {
    // A reload on a later step lands on step 1: the file is gone.
    if (window.location.hash) window.history.replaceState(null, "", path);
    const back = () => land();
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [path]);
  const go = useCallback(
    (next: number) => {
      window.history.pushState(null, "", addressOf(path, next));
      onNewer.current = true;
      setStep(next);
      requestAnimationFrame(() =>
        document.getElementById("page-title")?.focus(),
      );
    },
    [path],
  );
  return [step, go] as const;
}
