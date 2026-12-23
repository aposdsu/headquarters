"use client";

import { useRouter } from "next/navigation";
import type { ComponentType } from "react";

/**
 * A form that's empty, or shows what's saved, each time it's opened. The app
 * keeps a page it left as it was, so opened again by a link it would still
 * hold what they left behind. Going back finds the words where they were.
 */
export function startsAfresh<Props extends object>(
  Form: ComponentType<Props>,
): ComponentType<Props> {
  return function Afresh(props: Props) {
    const { bfcacheId } = useRouter();
    return <Form key={bfcacheId} {...props} />;
  };
}
