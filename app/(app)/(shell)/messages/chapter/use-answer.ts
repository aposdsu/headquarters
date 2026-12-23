"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * What HQ answers to a question asked as a sheet opens, and asked again with
 * `again`, which leaves the last answer up until the new one is here.
 */
export function useAnswer<T>(ask: () => Promise<T>): {
  answer: T | null;
  failed: boolean;
  again: () => Promise<void>;
} {
  const [asks] = useState(() => ask);
  const [answer, setAnswer] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const again = useCallback(async () => {
    setFailed(false);
    await asks().then(setAnswer, () => setFailed(true));
  }, [asks]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- set once it's answered
  useEffect(() => void again(), [again]);
  return { answer, failed, again };
}
