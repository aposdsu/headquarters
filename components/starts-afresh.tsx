"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useState, type ComponentType } from "react";

const StartOver = createContext(() => {});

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
    const [round, setRound] = useState(0);
    const around = use(StartOver);
    const startOver = () => {
      setRound((r) => r + 1);
      around();
    };
    return (
      <StartOver value={startOver}>
        <Form key={`${bfcacheId} ${round}`} {...props} />
      </StartOver>
    );
  };
}

/**
 * Starts the form over, and any form it's part of. Call it once something new
 * is made, in the same transition as leaving: gone back to, the form is empty
 * with a new id, so saving it again makes another one. With the old id, the
 * second would look like the first one sent twice, and nothing would be made.
 */
export const useStartOver = () => use(StartOver);
