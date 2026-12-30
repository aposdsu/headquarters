"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Settings opens its first page beside the sub-navigation. Once the person
// moves on, that page stays mounted but hidden, so a second copy of the same
// form would share its ids and double its labels: it's dropped instead.
export function OnlyOnThisPage({
  path,
  children,
}: {
  path: string;
  children: ReactNode;
}) {
  return usePathname() === path ? children : null;
}
