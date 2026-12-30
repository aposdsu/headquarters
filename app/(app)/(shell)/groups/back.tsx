"use client";

import { useNameWayBack } from "../../_shell/way-back";

/** Gives the app bar the way back from what's open over the list. */
export function NameWayBack({ label, href }: { label: string; href: string }) {
  useNameWayBack("/groups", label, href);
  return null;
}
