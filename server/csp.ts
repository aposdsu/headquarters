import {
  googleConsentOrigin,
  googleFrameOrigins,
  googleScriptOrigins,
  googleUploads,
} from "./google/urls.ts";
import { messagesAddress } from "./messages/address.ts";

// HQ's content security policy: pages may load only from HQ itself,
// PostHog's US addresses, R2, the messages service and the Google addresses
// below. A page that needs another address must add it here.
//
// No nonces: with cacheComponents, page shells are built ahead of time and
// can't carry a per-request nonce, so inline scripts are allowed instead, as
// Next.js's guide does for a policy without nonces.

const POSTHOG = "https://us.i.posthog.com";
const POSTHOG_ASSETS = "https://us-assets.i.posthog.com";
// Cloudflare R2: the browser uploads to signed links there and
// shows images straight from it.
// In end-to-end tests that's the fake R2 instead.
const R2 =
  process.env.APP_TEST_PAGES === "1" && process.env.R2_TEST_URL
    ? new URL(process.env.R2_TEST_URL).origin
    : "https://*.r2.cloudflarestorage.com";

// Connecting a member's Google Calendar posts a form that redirects to
// Google's permission screen, which form-action covers. In end-to-end
// tests that's the fake Google instead.
const GOOGLE_CONSENT = googleConsentOrigin();

// Google's file picker for shared files: its scripts, its sign-in window and
// the picker's own frame. In end-to-end tests that's the fake Google instead.
const PICKER_SCRIPTS = googleScriptOrigins();
const PICKER_FRAMES = googleFrameOrigins();

// The browser sends an uploaded shared file straight to Google Drive.
const DRIVE_UPLOADS = googleUploads();

// The messages service, where this copy of HQ has one: sending and showing
// photos and files, and the connection, which has a scheme of its own.
const MESSAGES = messagesAddress();
const MESSAGES_LIVE = MESSAGES
  ? ` ${MESSAGES} ${MESSAGES.replace(/^http/, "ws")}`
  : "";

// React needs eval in development only, to rebuild server errors' stacks.
const DEV_EVAL = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

const POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${POSTHOG_ASSETS} ${PICKER_SCRIPTS}${DEV_EVAL}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${R2}${MESSAGES ? ` ${MESSAGES}` : ""}`,
  "font-src 'self'",
  `connect-src 'self' ${POSTHOG} ${POSTHOG_ASSETS} ${R2} ${DRIVE_UPLOADS}${MESSAGES_LIVE}`,
  // Session recording compresses in a worker it starts from a blob.
  "worker-src 'self' blob:",
  `frame-src 'self' ${PICKER_FRAMES}`,
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${GOOGLE_CONSENT}`,
  "frame-ancestors 'none'",
].join("; ");

export function contentSecurityPolicy(): string {
  return POLICY;
}
