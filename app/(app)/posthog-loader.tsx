"use client";

import type { PostHog } from "posthog-js";
import { useEffect } from "react";
import { startBrowserPostHog, type BrowserConfig } from "@/lib/posthog";

let started: Promise<PostHog> | undefined;

/**
 * Starts PostHog in the browser for a signed-in member on the live site
 * (never on previews or tests). The layout renders it only then, so if the
 * member signs out without a full page load it unmounts and recording stops.
 */
export function PostHogLoader({ config }: { config: BrowserConfig }) {
  useEffect(() => {
    const first = !started;
    started ??= startBrowserPostHog({
      config,
      ready: pageLoaded(),
      // A separate chunk, fetched only here, so it isn't in the first load.
      load: () => import("posthog-js").then((m) => m.default),
    });
    if (!first && !config.options.disable_session_recording) {
      void started.then((posthog) => posthog.startSessionRecording());
    }
    return () =>
      void started?.then((posthog) => posthog.stopSessionRecording());
  }, [config]);
  return null;
}

/** This visit's recording, or undefined when nothing is being recorded. */
export async function recordingUrl(): Promise<string | undefined> {
  const posthog = await started;
  return posthog?.sessionRecordingStarted()
    ? posthog.get_session_replay_url()
    : undefined;
}

function pageLoaded(): Promise<void> {
  if (document.readyState === "complete") return Promise.resolve();
  return new Promise((resolve) =>
    window.addEventListener("load", () => resolve(), { once: true }),
  );
}
