import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { KeptPage } from "@/components/kept-page";

/**
 * In place of `notFound()` on a page with a form. Opened, a page that isn't
 * there is a 404. Drawn again along with a save's answer, a 404 would take what
 * they typed with it, so the form is told instead.
 */
export async function notFoundOrKept(): Promise<ReactNode> {
  if (!(await headers()).has("next-action")) notFound();
  return <KeptPage lost="deleted" />;
}
