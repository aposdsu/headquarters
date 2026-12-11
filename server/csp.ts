import { googleConsentOrigin } from "./google/urls.ts";

// HQ's content security policy (docs/adr/0012): pages may load only from HQ
// itself, PostHog's US addresses (docs/adr/0015), R2 and Google's
// permission screen. A ticket that needs another address adds it here.
//
// No nonces: with cacheComponents, page shells are built ahead of time and
// can't carry a per-request nonce, so inline scripts are allowed instead, as
// Next.js's guide does for a policy without nonces.

const POSTHOG = "https://us.i.posthog.com";
const POSTHOG_ASSETS = "https://us-assets.i.posthog.com";
// Cloudflare R2 (docs/adr/0002): the browser uploads to signed links there and
// shows images straight from it.
const R2 = "https://*.r2.cloudflarestorage.com";

// Connecting a member's Google Calendar posts a form that redirects to
// Google's permission screen (#113), which form-action covers. In end-to-end
// tests that's the fake Google instead.
const GOOGLE_CONSENT = googleConsentOrigin();

// React needs eval in development only, to rebuild server errors' stacks.
const DEV_EVAL = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

const POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${POSTHOG_ASSETS}${DEV_EVAL}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${R2}`,
  "font-src 'self'",
  `connect-src 'self' ${POSTHOG} ${POSTHOG_ASSETS} ${R2}`,
  // Session recording compresses in a worker it starts from a blob.
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${GOOGLE_CONSENT}`,
  "frame-ancestors 'none'",
].join("; ");

export function contentSecurityPolicy(): string {
  return POLICY;
}
