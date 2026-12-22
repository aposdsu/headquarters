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

// Placeholder copy, not yet worded by the designer.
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

  const state = (kind: Kind) => ({
    busy: sending === kind,
    disabled: sending !== undefined,
  });

  return (
    <div className="flex flex-col items-start gap-4">
      <p>
        Each button causes one error on purpose. Nothing in HQ changes. On the
        live site, each one shows in PostHog within a few minutes.
      </p>
      <noscript>
        <p>These buttons need JavaScript. Turn it on and reload the page.</p>
      </noscript>
      {result && (
        <Flash variant={result.thrown ? "info" : "danger"} className="w-full">
          {result.thrown
            ? `Thrown. Look for "Error check: ${result.kind}" in PostHog.`
            : "Couldn't cause the error, or HQ didn't answer. Check that you're still signed in, then try again."}
        </Flash>
      )}
      <Button onClick={throwInBrowser}>Throw in the browser</Button>
      <Button onClick={() => router.push("/system/error-check/page")}>
        Throw in a page
      </Button>
      <Button
        {...state("form action")}
        onClick={() => throwOnServer("form action", threwInAction)}
      >
        Throw in a form action
      </Button>
      <Button
        {...state("route handler")}
        onClick={() =>
          throwOnServer("route handler", () => threwByRoute("route", 500))
        }
      >
        Throw in a route handler
      </Button>
      <Button
        {...state("background failure")}
        onClick={() =>
          throwOnServer("background failure", () =>
            threwByRoute("background", 202),
          )
        }
      >
        Throw in the background
      </Button>
    </div>
  );
}
