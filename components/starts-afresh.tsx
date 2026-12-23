"use client";

import { useRouter } from "next/navigation";
import type { ComponentType } from "react";

/**
 * A form that's empty, or shows what's saved, each time it's opened. The app
 * keeps a page it left as it was, so opened again by a link it would still
 * hold what they left behind.
 *
 * Going back usually finds the form as it was left. Not one that lets go of
 * its changes on "Leave" (Assign positions, the two-step settings, what a term
 * carries over, the Membership table, member import and update), and not once
 * something else has refreshed the page meanwhile.
 */
export function startsAfresh<Props extends object>(
  Form: ComponentType<Props>,
): ComponentType<Props> {
  return function Afresh(props: Props) {
    const { bfcacheId } = useRouter();
    return <Form key={bfcacheId} {...props} />;
  };
}
