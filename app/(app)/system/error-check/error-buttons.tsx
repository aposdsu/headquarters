"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { throwInAction } from "./actions";

const viaRoute = (kind: "route" | "background") =>
  fetch("/api/error-check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind }),
  });

// Placeholder copy, not yet worded by the designer.
export function ErrorButtons() {
  const router = useRouter();
  const [thrown, setThrown] = useState<string>();

  function throwInBrowser() {
    // From a timer, so nothing of React's or HQ's catches it.
    setTimeout(() => {
      throw new Error("Error check: browser");
    });
    setThrown("browser");
  }

  async function throwInForm() {
    // The failed action rejects here; the error to look for is the server's.
    await throwInAction().catch(() => undefined);
    setThrown("form action");
  }

  async function throwOnServer(kind: "route" | "background", name: string) {
    await viaRoute(kind);
    setThrown(name);
  }

  return (
    <div className="flex flex-col items-start gap-4">
      <p>
        Each button causes one error on purpose. Nothing in HQ changes. On the
        live site, each one shows in PostHog within a few minutes.
      </p>
      {thrown && (
        <Flash variant="info" className="w-full">
          {`Thrown. Look for "Error check: ${thrown}" in PostHog.`}
        </Flash>
      )}
      <Button onClick={throwInBrowser}>Throw in the browser</Button>
      <Button onClick={() => router.push("/system/error-check/page")}>
        Throw in a page
      </Button>
      <form action={throwInForm}>
        <Button type="submit">Throw in a form action</Button>
      </form>
      <Button onClick={() => throwOnServer("route", "route handler")}>
        Throw in a route handler
      </Button>
      <Button onClick={() => throwOnServer("background", "background failure")}>
        Throw in the background
      </Button>
    </div>
  );
}
