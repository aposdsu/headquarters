import type { PostHogConfig } from "posthog-js";

// What the browser needs to start PostHog. Built on the
// server, so it holds only plain data the page can be sent.

/** process.env, or a test's stand-in: VERCEL_ENV and the NEXT_PUBLIC_POSTHOG_ values. */
export type PostHogEnv = Record<string, string | undefined>;

export type BrowserConfig = {
  apiKey: string;
  apiHost: string;
  options: Partial<PostHogConfig>;
};

/** Only the live site talks to PostHog: never development, previews or CI. */
export function isLive(env: PostHogEnv): boolean {
  return env.VERCEL_ENV === "production";
}

/**
 * The browser's PostHog settings, or null to load nothing. Only a signed-in
 * member on the live site gets PostHog. A member who turned recording off
 * still reports errors, but isn't recorded.
 */
export function posthogBrowserConfig(
  env: PostHogEnv,
  member: { recordVisits: boolean } | null,
): BrowserConfig | null {
  const apiKey = env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!isLive(env) || !apiKey || !member) return null;
  return {
    apiKey,
    apiHost: env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
    options: {
      defaults: "2026-08-30",
      // No effect in current posthog-js: IP addresses are discarded by the
      // project's "Discard client IP data" setting, set up with the account.
      ip: false,
      // Members are never identified, so PostHog makes no person profiles.
      person_profiles: "identified_only",
      // Its cookie stays with HQ, not every site on the chapter's domain.
      cross_subdomain_cookie: false,
      capture_exceptions: true,
      // Clicks never carry an element's text or attributes (names, emails).
      mask_all_text: true,
      mask_all_element_attributes: true,
      mask_personal_data_properties: true,
      disable_session_recording: !member.recordVisits,
      session_recording: { maskAllInputs: true, maskTextSelector: "*" },
    },
  };
}

type PostHogLike = { init(apiKey: string, options: object): unknown };

/**
 * Loads posthog-js once the page is ready, so it never slows the first load,
 * and starts it. It never calls identify: PostHog isn't told who anyone is.
 */
export async function startBrowserPostHog<P extends PostHogLike>({
  config,
  ready,
  load,
}: {
  config: BrowserConfig;
  ready: Promise<unknown>;
  load: () => Promise<P>;
}): Promise<P> {
  await ready;
  const posthog = await load();
  posthog.init(config.apiKey, config.options);
  return posthog;
}
