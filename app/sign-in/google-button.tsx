"use client";

import { useEffect, useState } from "react";
import { GoogleMark } from "@/components/google-mark";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { useInsideAnotherApp } from "@/lib/in-app-browser";
import { cn } from "@/lib/utils";
import { localPath, postAuth } from "@/lib/sign-in";

// "Sign in with Google", below the password panel with an "or" divider. Shown
// only while the google-sign-in switch is on, which the static page learns
// from /api/google-sign-in once it has loaded.

export function GoogleSignInButton({
  next,
  onFailed,
}: {
  /** The page to open after signing in, as the address gave it. */
  next: string | null;
  onFailed: (message: string) => void;
}) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const insideAnApp = useInsideAnotherApp();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/google-sign-in", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((answer: { on?: boolean } | null) => setOn(answer?.on === true))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  if (!on) return null;

  async function go() {
    if (busy) return;
    setBusy(true);
    const answer = await postAuth("/sign-in/social", {
      provider: "google",
      callbackURL: localPath(next),
      errorCallbackURL: "/",
    });
    const url =
      answer.ok && answer.data && typeof answer.data === "object"
        ? (answer.data as { url?: unknown }).url
        : undefined;
    if (typeof url === "string") {
      window.location.assign(url);
      return;
    }
    setBusy(false);
    // Placeholder copy, not yet worded by the designer.
    onFailed("Couldn't sign in with Google. Try again.");
  }

  return (
    <>
      <div
        className={cn("my-4 flex items-center gap-2 text-fg-muted", TYPE.small)}
      >
        <span aria-hidden className="h-px flex-1 bg-border-default" />
        or
        <span aria-hidden className="h-px flex-1 bg-border-default" />
      </div>
      {insideAnApp && (
        <p className={cn("mb-2 text-center text-fg-muted", TYPE.small)}>
          Google may not work inside this app. Open HQ in Safari or Chrome, or
          use your password.
        </p>
      )}
      <Button busy={busy} onClick={go} className="h-10 w-full lg:h-10">
        {!busy && <GoogleMark />}
        {busy ? "Connecting…" : "Sign in with Google"}
      </Button>
    </>
  );
}
