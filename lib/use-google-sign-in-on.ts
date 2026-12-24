import { useEffect, useState } from "react";

/**
 * Whether Google sign-in is switched on. For pages built once for everyone,
 * which can't read the switch themselves. Off until the answer comes.
 */
export function useGoogleSignInOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/google-sign-in", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((answer: { on?: boolean } | null) => setOn(answer?.on === true))
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return on;
}
