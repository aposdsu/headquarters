"use client";

import { useEffect, useRef } from "react";
import { setStart } from "./fields";
import { useKeptControl } from "./use-kept-control";

/**
 * Lets work that isn't in a form come back after signing in again: what a
 * page like the report builder holds in its own state. It's kept as one value,
 * under the same rules as a form. Fields that only change this value go inside
 * an element with `data-kept-with-page`, so they aren't kept twice.
 */
export function KeptState<T>({
  name,
  start,
  value,
  onRestore,
}: {
  name: string;
  /** What's saved, or what the page opened with: `value` is kept when it differs. */
  start: T;
  /** Plain data: it's stored as JSON. */
  value: T;
  onRestore: (value: T) => void;
}) {
  const scope = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLSpanElement>(null);
  useKeptControl(control, {
    label: name,
    get: () => value,
    set: (kept) => onRestore(kept as T),
  });
  // Next keeps earlier pages in the document. Their effects are cleaned up,
  // so only the page that's open is marked.
  useEffect(() => {
    const element = scope.current;
    if (!element) return;
    element.setAttribute("data-kept-scope", "");
    return () => element.removeAttribute("data-kept-scope");
  }, []);
  const startsAs = JSON.stringify(start);
  useEffect(() => {
    if (scope.current) setStart(scope.current, name, JSON.parse(startsAs));
  }, [name, startsAs]);
  return (
    <div ref={scope} id={`kept-${name}`} hidden>
      <span ref={control} />
    </div>
  );
}
