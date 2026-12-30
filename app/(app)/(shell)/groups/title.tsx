"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { onDesktop } from "./list";

/**
 * The details' title. On a phone or tablet the details take the list's place,
 * so focus moves to it when they're opened.
 */
export function DetailTitle({
  opened,
  children,
}: {
  /** Chosen, not only shown because nothing is. */
  opened: boolean;
  children: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (opened && !onDesktop()) title.current?.focus();
  }, [opened]);
  return (
    <h2
      ref={title}
      tabIndex={-1}
      className="text-xl leading-7 font-semibold wrap-anywhere"
    >
      {children}
    </h2>
  );
}
