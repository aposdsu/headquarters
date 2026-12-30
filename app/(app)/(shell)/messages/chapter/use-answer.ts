"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Refused } from "./hq";

/**
 * What HQ answers to a question asked as a sheet opens, and asked again with
 * `again`, which leaves the last answer up until the new one is here.
 */
export function useAnswer<T>(ask: () => Promise<T>): {
  answer: T | null;
  /** Whether HQ said no or didn't answer; null when neither. */
  failed: "refused" | "unanswered" | null;
  again: () => Promise<void>;
  /**
   * The answer to the question on its way, asking when none is: null when it
   * gets none.
   */
  load: () => Promise<T | null>;
} {
  const [asks] = useState(() => ask);
  const [answer, setAnswer] = useState<T | null>(null);
  const [failed, setFailed] = useState<"refused" | "unanswered" | null>(null);
  const asking = useRef<Promise<T | null>>(null);
  const send = useCallback(() => {
    setFailed(null);
    const asked: Promise<T | null> = asks().then(
      (answered) => {
        asking.current = null;
        setAnswer(answered);
        return answered;
      },
      (error) => {
        asking.current = null;
        setFailed(error instanceof Refused ? "refused" : "unanswered");
        return null;
      },
    );
    asking.current = asked;
    return asked;
  }, [asks]);
  const load = useCallback(() => asking.current ?? send(), [send]);
  const again = useCallback(async () => void (await send()), [send]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- set once it's answered
  useEffect(() => void again(), [again]);
  return { answer, failed, again, load };
}
