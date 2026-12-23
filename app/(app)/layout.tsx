import { headers } from "next/headers";
import { Suspense } from "react";
import { isLive } from "@/lib/posthog";
import { getDb } from "@/server/db";
import { posthogConfigForRequest } from "@/server/recording";
import { BottomBarRoom } from "./bottom-bar-room";
import { PostHogLoader } from "./posthog-loader";

// Pages that depend on who's signed in, starting with `/` (the sign-in screen
// or a member's home). Public pages such as About and the privacy notice sit
// outside this group, so they stay static and never wake the database (its
// free plan has limited awake hours), and PostHog never loads on them.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      {children}
      <BottomBarRoom />
      <Suspense>
        <PostHog />
      </Suspense>
    </>
  );
}

/** PostHog for a signed-in member on the live site; nothing anywhere else. */
async function PostHog() {
  // Read the request first, so the environment is read when the page is
  // served, not baked in when it's built.
  const requestHeaders = await headers();
  if (!isLive(process.env)) return null;
  const config = await posthogConfigForRequest({
    headers: requestHeaders,
    db: getDb(),
    env: process.env,
  });
  return config && <PostHogLoader config={config} />;
}
