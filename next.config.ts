import { withPostHogConfig } from "@posthog/nextjs-config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // PDF.js draws shared PDFs' first pages for their thumbnails. It loads its
  // own files by path, so it stays outside the bundle.
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  // /design reads the design file from disk at request time (app/design),
  // so ship design-file/ with that function. tools/ and README.md aren't served.
  // The help text inside the app shell is read from disk at request time too.
  outputFileTracingIncludes: {
    // The fonts PDF.js reads for a PDF that doesn't carry its own.
    "/api/jobs/*": ["./node_modules/pdfjs-dist/standard_fonts/*"],
    "/help/in-app": ["./content/help-page.md"],
    "/system/help": ["./content/help-page.md"],
    "/design/*": [
      "./design-file/index.html",
      "./design-file/css/*.css",
      "./design-file/js/*.js",
    ],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Production builds upload source maps to PostHog, so its errors point to
// the right line, then delete them so they aren't served.
// POSTHOG_API_KEY is a personal key allowed to write error tracking, and
// POSTHOG_PROJECT_ID the project's number; both live in Vercel's Production
// environment only. Previews and local builds skip this.
const { VERCEL_ENV, POSTHOG_API_KEY, POSTHOG_PROJECT_ID } = process.env;

export default VERCEL_ENV === "production" && POSTHOG_API_KEY
  ? withPostHogConfig(nextConfig, {
      personalApiKey: POSTHOG_API_KEY,
      projectId: POSTHOG_PROJECT_ID,
      // A failed upload is logged, not a failed release.
      sourcemaps: { failOnError: false },
    })
  : nextConfig;
