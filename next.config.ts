import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // /design reads the design file from disk at request time (app/design),
  // so ship design-file/ with that function. tools/ and README.md aren't served.
  outputFileTracingIncludes: {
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

export default nextConfig;
