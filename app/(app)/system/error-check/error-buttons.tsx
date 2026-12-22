"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { throwInAction } from "./actions";

const TIMEOUT_MS = 15_000;

/** Whether the route answered as it does when the error really happened. */
async function threwByRoute(
  kind: "route" | "background",
  expected: number,
): Promise<boolean> {
  const response = await fetch("/api/error-check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response.status === expected;
}

/**
 * Whether the action failed on the server. Next.js puts a digest on those
 * errors only, so a lost connection isn't mistaken for one. Refused, the
 * action returns without failing.
 */
function threwInAction(): Promise<boolean> {
  return Promise.race([
    throwInAction().then(
      () => false,
      (error: unknown) => error instanceof Error && "digest" in error,
    ),
    new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(false), TIMEOUT_MS),
    ),
  ]);
}

type Kind = "browser" | "form action" | "route handler" | "background failure";

export function ErrorButtons() {
  const router = useRouter();
  const [sending, setSending] = useState<Kind>();
  const [result, setResult] = useState<{ kind: Kind; thrown: boolean }>();

  function throwInBrowser() {
    // From a timer, so nothing of React's or HQ's catches it.
    setTimeout(() => {
      throw new Error("Error check: browser");
    });
    setResult({ kind: "browser", thrown: true });
  }

  async function throwOnServer(kind: Kind, threw: () => Promise<boolean>) {
    setSending(kind);
    setResult(undefined);
    const thrown = await threw().catch(() => false);
    setResult({ kind, thrown });
    setSending(undefined);
  }

  const waiting = sending !== undefined;
  const state = (kind: Kind) => ({
    busy: sending === kind,
    disabled: waiting,
  });
  const label = (kind: Kind, words: string) =>
    sending === kind ? "Causing…" : words;

  return (
    <div className="flex flex-col items-start gap-4">
      <p>
        Each button causes one error on purpose, to check that PostHog receives
        it. Nothing in HQ changes. Errors reach PostHog only from the live site,
        within a few minutes.
      </p>
      <noscript>
        <p className="rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Causing an error needs JavaScript. Turn it on in your browser to check
          that errors reach PostHog.
        </p>
      </noscript>
      {result && (
        <Flash variant={result.thrown ? "info" : "danger"} className="w-full">
          {result.thrown
            ? `Error caused. In PostHog, look for “Error check: ${result.kind}”.`
            : "Couldn't cause the error. Check your connection and that you're still signed in, then try again."}
        </Flash>
      )}
      <Button disabled={waiting} onClick={throwInBrowser}>
        Cause a browser error
      </Button>
      <Button
        disabled={waiting}
        onClick={() => router.push("/system/error-check/page")}
      >
        Cause a page error
      </Button>
      <Button
        {...state("form action")}
        onClick={() => throwOnServer("form action", threwInAction)}
      >
        {label("form action", "Cause a form action error")}
      </Button>
      <Button
        {...state("route handler")}
        onClick={() =>
          throwOnServer("route handler", () => threwByRoute("route", 500))
        }
      >
        {label("route handler", "Cause a route handler error")}
      </Button>
      <Button
        {...state("background failure")}
        onClick={() =>
          throwOnServer("background failure", () =>
            threwByRoute("background", 202),
          )
        }
      >
        {label("background failure", "Cause a background error")}
      </Button>
    </div>
  );
}
