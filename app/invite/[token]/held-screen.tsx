"use client";

import { useState, type ReactNode } from "react";

/**
 * Keeps up the screen the page first showed. Accepting signs the person in, so
 * Next re-renders this page in the same answer, when the link already reads as
 * used; the form has to stay, busy, until the next page arrives. Without
 * `form`, as on a later visit to a used link, it shows `children`.
 */
export function HeldScreen({
  form,
  children,
}: {
  form?: ReactNode;
  children?: ReactNode;
}) {
  const [first] = useState(form);
  return first ?? children;
}
