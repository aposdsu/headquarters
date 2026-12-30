import { useEffect, useState } from "react";

/**
 * Whether Google sign-in and Google Calendar are switched on. For pages built
 * once for everyone, which can't read the switches themselves. Off until the
 * answer comes.
 */
export function useGoogleSwitches(): { signIn: boolean; calendar: boolean } {
  const [on, setOn] = useState({ signIn: false, calendar: false });
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/google-sign-in", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((answer: { on?: boolean; calendar?: boolean } | null) =>
        setOn({
          signIn: answer?.on === true,
          calendar: answer?.calendar === true,
        }),
      )
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return on;
}

/** Whether Google sign-in is switched on, as useGoogleSwitches says. */
export function useGoogleSignInOn(): boolean {
  return useGoogleSwitches().signIn;
}
