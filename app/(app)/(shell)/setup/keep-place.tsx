"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { HEIGHT_COOKIE } from "./kept-height";

/** Remembers how tall its boxes are, so the next visit keeps their place while they load. */
export function KeepPlace({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const save = () => {
      // While another page shows, this one is kept hidden with no height.
      if (box.childElementCount > 0 && box.offsetHeight === 0) return;
      document.cookie = `${HEIGHT_COOKIE}=${box.offsetHeight}; path=/; max-age=31536000; samesite=lax`;
    };
    // An empty one is hidden, and a browser reports no size for that.
    save();
    const watch = new ResizeObserver(save);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-testid="home-setup"
      className="flex flex-col gap-4 empty:hidden"
    >
      {children}
    </div>
  );
}
