"use client";

import { useCallback, useEffect, useState } from "react";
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
  /** As `again`, resolving with the answer, or null when there's none. */
  load: () => Promise<T | null>;
} {
  const [asks] = useState(() => ask);
  const [answer, setAnswer] = useState<T | null>(null);
  const [failed, setFailed] = useState<"refused" | "unanswered" | null>(null);
  const load = useCallback(async () => {
    setFailed(null);
    return asks().then(
      (answered) => {
        setAnswer(answered);
        return answered;
      },
      (error) => {
        setFailed(error instanceof Refused ? "refused" : "unanswered");
        return null;
      },
    );
  }, [asks]);
  const again = useCallback(async () => void (await load()), [load]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- set once it's answered
  useEffect(() => void again(), [again]);
  return { answer, failed, again, load };
}
