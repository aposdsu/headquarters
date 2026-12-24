import type { PostHogConfig } from "posthog-js";
import {
  isFailure,
  type Measured,
  type MeasuredEvent,
} from "./messages/measure.ts";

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

const ADDRESS = "https://us.i.posthog.com";

/**
 * Where the messages service reports its own errors, or null for nowhere. The
 * key is public: every browser gets it too.
 */
export function posthogForService(
  env: PostHogEnv,
): { token: string; address: string } | null {
  const token = env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!isLive(env) || !token) return null;
  return { token, address: env.NEXT_PUBLIC_POSTHOG_HOST || ADDRESS };
}

/**
 * The browser's PostHog settings, or null to load nothing. Only a signed-in
 * member on the live site gets PostHog. A member who turned recording off
 * still reports errors, but isn't recorded, and neither are their pages and
 * taps (countVisits).
 */
export function posthogBrowserConfig(
  env: PostHogEnv,
  member: { recordVisits: boolean } | null,
): BrowserConfig | null {
  const apiKey = env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!isLive(env) || !apiKey || !member) return null;
  return {
    apiKey,
    apiHost: env.NEXT_PUBLIC_POSTHOG_HOST || ADDRESS,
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
      // Where a visit came from is the last page's address, or another site's.
      save_referrer: false,
      save_campaign_params: false,
      // HQ uses none of these. Feature flags would send the first page's
      // address, and the browser's log can hold anything.
      advanced_disable_feature_flags: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      enable_recording_console_log: false,
      logs: { captureConsoleLogs: false },
      disable_session_recording: !member.recordVisits,
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: "*",
        recordHeaders: false,
        recordBody: false,
        captureCanvas: { recordCanvas: false },
      },
    },
  };
}

type PostHogLike = {
  init(apiKey: string, options: object): unknown;
  reset?(resetDeviceId: boolean): unknown;
  capture?(event: string, properties: object, options?: object): unknown;
};

/** PostHog in this page, once it has started. */
let running: PostHogLike | undefined;
let countsVisits = false;

/**
 * Whether anything but an error may be sent: not for a member who turned
 * recording off, nor on a page outside the signed-in ones.
 */
export function countVisits(on: boolean) {
  countsVisits = on;
}

let hidesMessages = false;

/**
 * From now on, and until the page is loaded again, an error says its kind and
 * where it happened and not its message: it could quote a chat on screen.
 */
export function hideErrorMessages() {
  hidesMessages = true;
}

/**
 * Tells PostHog how Messages works. Nothing waits for it, and nothing is said
 * when it fails or PostHog isn't here. `now` is for when the page may be going.
 */
export function measure<E extends MeasuredEvent>(
  event: E,
  values: Measured[E],
  { now = false } = {},
) {
  try {
    running?.capture?.(
      event,
      values,
      now ? { send_instantly: true } : undefined,
    );
  } catch {
    // Messages goes on without it.
  }
}

/**
 * Loads posthog-js once the page is ready, so it never slows the first load,
 * and starts it. It never calls identify: PostHog isn't told who anyone is.
 * Everything it sends is cleaned first.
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
  const [posthog, { cleaning }] = await Promise.all([
    load(),
    import("./posthog-clean.ts"),
  ]);
  posthog.init(
    config.apiKey,
    cleaning(
      { ...config.options, api_host: config.apiHost },
      {
        origin: globalThis.location?.origin ?? "",
        sends: (event) =>
          countsVisits || event === "$exception" || isFailure(event),
        hidesMessages: () => hidesMessages,
      },
    ),
  );
  running = posthog;
  return posthog;
}

const POSTHOG_KEPT = /^ph_.+_posthog$/;

/**
 * Has PostHog take whoever uses this browser next for someone new, when a
 * member signs out: its random ID would otherwise join their visits to the
 * next ones for a year.
 */
export function forgetVisitor() {
  // Its stored copies first, for a page where PostHog hasn't started.
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key && POSTHOG_KEPT.test(key)) localStorage.removeItem(key);
  }
  for (const cookie of document.cookie.split("; ")) {
    const [name = ""] = cookie.split("=");
    if (POSTHOG_KEPT.test(name))
      document.cookie = `${name}=; path=/; max-age=0`;
  }
  // The device's ID too: a plain reset keeps it.
  running?.reset?.(true);
}
