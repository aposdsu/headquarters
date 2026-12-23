import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { posthogBrowserConfig } from "@/lib/posthog";

// The privacy notice says what HQ uses cookies for. Each cookie HQ sets is
// matched below to the words that cover it, and a new one fails here until the
// notice covers it too. What the sign-in library sets isn't found by this: the
// session, a sign-in waiting for its code, and Google sign-in's own check.

const SIGNED_IN = "to keep you signed in";
const GOOGLE = "to connect a Google account if you ask";
const PAGE = "to remember how you've set up a page";

const COOKIES: Record<string, string> = {
  app_sidebar: PAGE,
  "events-show": PAGE,
  "events-summary": PAGE,
  "family-tree-view": PAGE,
  "hq-google-connect": GOOGLE,
  "hq-google-wrong-account": GOOGLE,
  "hq-members-view": PAGE,
  two_factor: SIGNED_IN,
};

/** The files that write a cookie, each through a name above. */
const WRITERS = [
  "app/(app)/(shell)/members/directory.tsx",
  "app/(app)/(shell)/members/family-tree/screen.tsx",
  "app/(app)/(shell)/settings/chapter/google/actions.ts",
  "app/(app)/_shell/shell.tsx",
  "app/api/google/callback/route.ts",
  // Passes on the sign-in library's own.
  "app/session-ended/route.ts",
  "lib/events-cookies.ts",
];

const code = ["app", "components", "lib", "server"].flatMap((root) =>
  readdirSync(root, { recursive: true })
    .map((entry) => join(root, String(entry)).replaceAll("\\", "/"))
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => ({ file, text: readFileSync(file, "utf8") })),
);
const notice = readFileSync("content/privacy-notice.md", "utf8");

test("every cookie HQ sets is one the privacy notice covers", () => {
  const names = code.flatMap(({ text }) =>
    [...text.matchAll(/\w*COOKIE\w* = "([^"]+)"/g)].map((m) => m[1]!),
  );
  expect([...new Set(names)].sort()).toEqual(Object.keys(COOKIES).sort());
  for (const [name, words] of Object.entries(COOKIES)) {
    expect(notice, name).toContain(words);
  }
});

test("cookies are written only where a named one is", () => {
  const writes =
    /document\.cookie =|cookies\(\)\)\.set\(|\.cookies\.set\(|"set-cookie"|store\.set\(/;
  expect(
    code
      .filter(({ text }) => writes.test(text))
      .map(({ file }) => file)
      .sort(),
  ).toEqual([...WRITERS].sort());
});

test("PostHog's cookie stays with HQ, as the notice says", () => {
  const config = posthogBrowserConfig(
    { VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "key" },
    { recordVisits: true },
  );
  expect(config?.options.cross_subdomain_cookie).toBe(false);
  expect(notice).toContain("None of them follow you to other sites");
});
