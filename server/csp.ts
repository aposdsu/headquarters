// HQ's content security policy (docs/adr/0012): pages may load only from HQ
// itself and PostHog's US addresses (docs/adr/0015). A ticket that needs
// another address (Google's, for example) adds it here.
//
// No nonces: with cacheComponents, page shells are built ahead of time and
// can't carry a per-request nonce, so inline scripts are allowed instead, as
// Next.js's guide does for a policy without nonces.

const POSTHOG = "https://us.i.posthog.com";
const POSTHOG_ASSETS = "https://us-assets.i.posthog.com";

// React needs eval in development only, to rebuild server errors' stacks.
const DEV_EVAL = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

const POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${POSTHOG_ASSETS}${DEV_EVAL}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  `connect-src 'self' ${POSTHOG} ${POSTHOG_ASSETS}`,
  // Session recording compresses in a worker it starts from a blob.
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function contentSecurityPolicy(): string {
  return POLICY;
}
