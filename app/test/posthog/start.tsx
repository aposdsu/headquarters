"use client";

import { useEffect, useState, type ComponentProps } from "react";
import {
  countVisits,
  posthogBrowserConfig,
  startBrowserPostHog,
} from "@/lib/posthog";

/**
 * Starts PostHog as the live site does, for a test that answers in PostHog's
 * place. `recordVisits` is the member's own setting.
 */
export function StartPostHog({
  recordVisits = true,
  ...props
}: { recordVisits?: boolean } & ComponentProps<"p">) {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const config = posthogBrowserConfig(
      { VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "phc_test" },
      { recordVisits },
    )!;
    countVisits(recordVisits);
    void startBrowserPostHog({
      config: {
        ...config,
        // It sends nothing from a browser that a program drives, otherwise.
        options: { ...config.options, opt_out_useragent_filter: true },
      },
      ready: Promise.resolve(),
      load: () => import("posthog-js").then((m) => m.default),
    }).then(() => setStarted(true));
    return () => countVisits(false);
  }, [recordVisits]);
  return (
    <p role="status" {...props}>
      {started ? "Started" : "Starting"}
    </p>
  );
}

export function ThrowButton() {
  return (
    <button
      type="button"
      onClick={() => {
        throw new Error(
          `No answer from ${window.location.href} for jordan@example.org`,
        );
      }}
    >
      Cause an error
    </button>
  );
}
