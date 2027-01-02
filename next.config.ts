import { execFileSync } from "node:child_process";
import { withPostHogConfig } from "@posthog/nextjs-config";
import type { NextConfig } from "next";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from "next/constants";

const isLiveBuild = process.env.VERCEL_ENV === "production";

const nextConfig: NextConfig = {
  /* config options here */
  env: {
    // Whether lib/messages/load-stand-in.ts has anything to load. Written into
    // the code as it's built, so the live site's files leave the stand-in out.
    APP_STAND_IN: isLiveBuild ? "" : "1",
  },
  experimental: {
    agentFeedback: false,
  },
  cacheComponents: true,
  // Grants and admins moved from Permissions to Role assignments.
  async redirects() {
    const tab = (value: string) => [
      { type: "query" as const, key: "tab", value },
    ];
    return [
      {
        source: "/permissions/grants",
        destination: "/roles",
        permanent: false,
      },
      {
        source: "/permissions/grants/new",
        destination: "/roles",
        permanent: false,
      },
      {
        source: "/permissions/admins",
        destination: "/roles?tab=admins",
        permanent: false,
      },
      {
        source: "/permissions",
        has: tab("grants"),
        destination: "/roles",
        permanent: false,
      },
      {
        source: "/permissions",
        has: tab("admins"),
        destination: "/roles?tab=admins",
        permanent: false,
      },
    ];
  },
  // PDF.js draws shared PDFs' first pages for their thumbnails. It loads its
  // own files by path, so it stays outside the bundle.
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  // /design reads the design file from disk at request time (app/design),
  // so ship design-file/ with that function. tools/ and README.md aren't served.
  // The help text inside the app shell is read from disk at request time too.
  outputFileTracingIncludes: {
    // The fonts PDF.js reads for a PDF that doesn't carry its own. Only jobs
    // read them. Off the live site the mock QStash runs a job inside whichever
    // page or route booked it, so there every one has them.
    [isLiveBuild ? "/api/jobs/*" : "/*"]: [
      "./node_modules/pdfjs-dist/standard_fonts/*",
    ],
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

// The lists kept as one file per entry (feature switches, menu entries,
// background work, route rules) are built into gitignored indexes by
// `pnpm lists`. `pnpm dev` and `pnpm build` build them first; starting Next
// any other way with one missing or out of date stops here, saying so.
function config(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD) {
    execFileSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        "scripts/lists.ts",
        "--check",
      ],
      { stdio: "inherit" },
    );
  }
  return nextConfig;
}

// Production builds upload source maps to PostHog, so its errors point to
// the right line, then delete them so they aren't served.
// POSTHOG_API_KEY is a personal key allowed to write error tracking, and
// POSTHOG_PROJECT_ID the project's number; both live in Vercel's Production
// environment only. Previews and local builds skip this.
const { VERCEL_ENV, POSTHOG_API_KEY, POSTHOG_PROJECT_ID } = process.env;

export default VERCEL_ENV === "production" && POSTHOG_API_KEY
  ? withPostHogConfig(config, {
      personalApiKey: POSTHOG_API_KEY,
      projectId: POSTHOG_PROJECT_ID,
      // A failed upload is logged, not a failed release.
      sourcemaps: { failOnError: false },
    })
  : config;
