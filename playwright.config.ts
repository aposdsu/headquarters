import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { generateVAPIDKeys } from "web-push";
import {
  GITHUB_APP_ID,
  GITHUB_APP_PRIVATE_KEY,
  GITHUB_APP_REPOSITORY,
} from "./tests/acceptance/fake-github-server";
import { SERVER_GOOGLE_ENV } from "./tests/support/google-accounts";
import { requireLocalDatabase } from "./tests/support/local-database";
import { UNSORTED_SPECS } from "./tests/support/unsorted-specs";
import {
  GITHUB_PORT,
  GOOGLE_PORT,
  LINK_PORT,
  NEON_PORT,
  OFF_PORT,
  PORT,
  R2_PORT,
  SERVICES_PORT,
  baseURL,
  githubURL,
  googleURL,
  neonURL,
  offURL,
  r2URL,
  servicesURL,
} from "./tests/support/ports";
import {
  MESSAGES_PORT,
  MESSAGES_SECRET,
  messagesURL,
} from "./tests/support/messages-service";

// The end-to-end suite: every acceptance test in tests/acceptance/, run against
// the production build, each at the size it's for (tests/README.md): phone width
// unless the test is marked @desktop (desktop width only) or @both (both), so
// layout bugs show up before review. A spec on the unsorted list
// (tests/support/unsorted-specs.ts) hasn't been read for size yet, so all its
// tests run at both.
// Specs import `test` from tests/support/test.ts, which checks every page with axe.
//
// Servers (ports 3100 to 3107, or from E2E_PORT: tests/support/ports.ts):
// - the app on PORT;
// - a second app on OFF_PORT with every feature switch off, for the short set
//   of tests that check a switched-off feature looks like it doesn't exist. Those
//   specs (*.switches-off.spec.ts) point themselves at it with
//   test.use({ baseURL }), so they are sized like every other test;
// - the fake Google on GOOGLE_PORT that members' calendar connections talk to
//   (tests/acceptance/fake-google-server.ts). The app swaps Google's
//   addresses for it only when APP_TEST_PAGES=1 (server/google/urls.ts);
// - the fake GitHub on GITHUB_PORT that bug reports are filed with
//   (tests/acceptance/fake-github-server.ts), under the same rule;
// - the fake web on LINK_PORT that pasted links are read from
//   (tests/acceptance/fake-link-server.ts): with APP_TEST_PAGES=1 the app
//   connects every host ending in .test to LINK_TEST_ADDRESS.
//
// - the messages service on MESSAGES_PORT, run by wrangler with no Cloudflare
//   account, only with E2E_MESSAGES=1: starting it is slow, and only the
//   messages-live specs need it. Without it those specs are left out and
//   Messages shows made-up chats.
//
// Two settings for a run with the switches set as they'll be at launch, both
// worked out by scripts/launch-switches.ts:
// - E2E_SWITCHES: the main app's APP_SWITCHES, such as "on except store";
// - E2E_IGNORE: spec files to leave out, separated by commas.
requireLocalDatabase();

const ci = Boolean(process.env.CI);
const withMessages = process.env.E2E_MESSAGES === "1";
// A new folder each run, removed afterwards, for what the messages service saves.
// With an earlier run's it would take this run's new database for old news and go
// on calling that run's address. The config is read again by each worker, which
// keeps the first one's.
if (withMessages && !process.env.MESSAGES_STATE) {
  const made = mkdtempSync(path.join(tmpdir(), "messages-e2e-"));
  process.env.MESSAGES_STATE = made;
  process.on("exit", () => {
    try {
      rmSync(made, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Windows can still hold a file of a server that just stopped.
    }
  });
}
const ignored = (process.env.E2E_IGNORE ?? "")
  .split(",")
  .filter(Boolean)
  .map((file) => `**/${file}`);

// Made-up values for the e2e server only; the sign-in helper in
// tests/support/auth.ts signs cookies with the same secret. The database comes
// from DATABASE_URL (a throwaway Postgres on this computer).
const E2E_ENV = {
  APP_TEST_PAGES: "1",
  BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-0123456789",
  BETTER_AUTH_URL: baseURL,
  // Made-up chapter details for the reading pages (/about, /privacy).
  CHAPTER_NAME: "APO",
  CHAPTER_CONTACT_EMAIL: "contact@example.org",
};
// The app servers' only: commands a spec runs (the project-setup spec runs Vitest)
// must not see these, or their switch and Google tests change.
const vapid = generateVAPIDKeys();
const SERVER_ENV = {
  // Empty when they aren't set, or Next would take the shared development
  // database's from .env.local.
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED ?? "",
  // Test-only: every feature switch on, so the suite tests unfinished features,
  // unless the run says otherwise.
  APP_SWITCHES: process.env.E2E_SWITCHES || "on",
  GOOGLE_TEST_URL: googleURL,
  // The fake GitHub, with the key pair it checks signatures against.
  GITHUB_TEST_URL: githubURL,
  GITHUB_APP_ID,
  GITHUB_APP_PRIVATE_KEY,
  GITHUB_APP_REPOSITORY,
  // The fake web (tests/acceptance/fake-link-server.ts) for hosts ending in .test.
  LINK_TEST_ADDRESS: `127.0.0.1:${LINK_PORT}`,
  // The fake Neon (tests/acceptance/fake-neon-server.ts) the System page reads.
  NEON_API_URL: `${neonURL}/api/v2`,
  NEON_API_KEY: "e2e-neon-key",
  NEON_PROJECT_ID: "e2e-neon-project",
  // The fake Cloudflare API, PostHog queries and status pages
  // (tests/acceptance/fake-services-server.ts) the Services pages read, with
  // made-up read-only keys. QStash has no token here, so jobs stay local.
  CLOUDFLARE_TEST_URL: `${servicesURL}/client/v4`,
  CLOUDFLARE_READ_TOKEN: "e2e-cloudflare-read",
  CLOUDFLARE_DOMAIN: "example.org",
  POSTHOG_TEST_URL: servicesURL,
  POSTHOG_READ_KEY: "e2e-posthog-read",
  POSTHOG_PROJECT_ID: "e2e-posthog-project",
  STATUS_TEST_URL: `${servicesURL}/status`,
  // The fake R2 (tests/support/fake-r2-server.ts); its made-up keys are
  // the ones the fake checks signatures with.
  R2_TEST_URL: r2URL,
  R2_ACCOUNT_ID: "e2e-account",
  R2_BUCKET: "hq-e2e-private",
  R2_ACCESS_KEY_ID: "FAKEACCESSKEY",
  R2_SECRET_ACCESS_KEY: "fake-secret-key",
  GOOGLE_MEMBERS_CLIENT_ID: "e2e-members-client",
  GOOGLE_MEMBERS_CLIENT_SECRET: "e2e-members-secret",
  // HQ's own accounts, and the client that got their access; the fake Google
  // answers both this client and the members' one.
  ...SERVER_GOOGLE_ENV,
  // The internal project's API key, which reads a Drive file anyone can open.
  GOOGLE_API_KEY: "e2e-api-key",
  // A pair made for this run, so Notification settings offers push.
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  // Empty when it isn't running, or Next would take .env.local's.
  MESSAGES_URL: withMessages ? messagesURL : "",
  MESSAGES_SECRET: withMessages ? MESSAGES_SECRET : "",
};
// Set here so the web server and the test workers both inherit them.
Object.assign(process.env, E2E_ENV);

// Specs that change something the whole chapter shares (two-step sign-in, the
// chapter's name and settings, feature switches) are named *.alone.spec.ts or
// *.alone.switches-off.spec.ts. They run one at a time, after every other spec,
// so no test sees another's change. CI splits each of their projects over two
// runners, each with its own database.
const ALONE = /\.alone(\.switches-off)?\.spec\.ts$/;
// Left out where the messages service isn't running.
const LIVE = /(^|[\\/])messages-live[^\\/]*\.spec\.ts$/;
const besideOthers = withMessages
  ? ALONE
  : new RegExp(`${ALONE.source}|${LIVE.source}`);
const NOT_BESIDE_OTHERS =
  ignored.length > 0 ? [besideOthers, ...ignored] : besideOthers;
const NOT_ALONE = withMessages ? ignored : [LIVE, ...ignored];

// Playwright matches a grep against a test's project, file, titles and tags, so
// an unsorted file can be picked by its name.
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const unsorted = UNSORTED_SPECS.map(
  (file) => new RegExp(`(^|[\\s\\\\/])${escaped(file)}(\\s|$)`),
);
// A mark ends at a space or the end of the title, not at "@desktop-other".
const desktopOnly = /@desktop(?![\w-])/;
const phoneTests = { grepInvert: desktopOnly };
const desktopTests = { grep: [/@(desktop|both)(?![\w-])/, ...unsorted] };

// E2E_BROWSER=webkit runs the same tests in Playwright's WebKit engine, the
// one Safari uses, for a check on a change to scrolling or layout. CI and the
// default local run stay on Chromium.
const webkit = process.env.E2E_BROWSER === "webkit";
// Phones are designed at 390px wide.
const phone = {
  ...devices[webkit ? "iPhone 15" : "Pixel 7"],
  viewport: { width: 390, height: 844 },
};
const desktop = {
  ...devices[webkit ? "Desktop Safari" : "Desktop Chrome"],
  viewport: { width: 1280, height: 800 },
};

export default defineConfig({
  testDir: "tests/acceptance",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  // Two on CI's four-core runners, which also run the apps, the database and
  // the browsers. Three is a quarter faster on the heaviest specs, but it needs
  // a full run with no tests getting in each other's way first. Four was no
  // faster and timed a test out. Playwright's own default elsewhere.
  workers: ci ? 2 : undefined,
  forbidOnly: ci,
  // No retries on a pull request: a test that only passes on a second try is
  // broken, and it shows there. The merge queue retries once, so a flaky test
  // doesn't send every queued pull request behind it back to the start; the
  // job's summary still lists it as flaky (tests/support/ci-reporter.ts).
  // The nightly run retries too, so it only reports what fails twice.
  retries: ["merge_group", "schedule"].includes(
    process.env.GITHUB_EVENT_NAME ?? "",
  )
    ? 1
    : 0,
  reporter: ci
    ? [["list"], ["github"], ["./tests/support/ci-reporter.ts"]]
    : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "phone",
      ...phoneTests,
      testIgnore: NOT_BESIDE_OTHERS,
      use: phone,
    },
    {
      name: "desktop",
      ...desktopTests,
      testIgnore: NOT_BESIDE_OTHERS,
      use: desktop,
    },
    // The dependencies keep a full local run, which has one database, from
    // starting these beside the specs above or beside each other.
    {
      name: "phone-alone",
      ...phoneTests,
      testMatch: ALONE,
      testIgnore: NOT_ALONE,
      workers: 1,
      dependencies: ["phone", "desktop"],
      use: phone,
    },
    {
      name: "desktop-alone",
      ...desktopTests,
      testMatch: ALONE,
      testIgnore: NOT_ALONE,
      workers: 1,
      dependencies: ["phone", "desktop", "phone-alone"],
      use: desktop,
    },
  ],
  // Started in order: locally the first one builds, so the second only starts.
  webServer: [
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/support/fake-r2-server.ts`,
      url: `http://localhost:${R2_PORT}/__fake/health`,
      env: { PORT: String(R2_PORT), R2_PORT: String(R2_PORT) },
      reuseExistingServer: !ci,
    },
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-google-server.ts`,
      url: `http://localhost:${GOOGLE_PORT}/__fake/health`,
      env: { PORT: String(GOOGLE_PORT) },
      reuseExistingServer: !ci,
    },
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-services-server.ts`,
      url: `${servicesURL}/__fake/health`,
      env: { PORT: String(SERVICES_PORT) },
      reuseExistingServer: !ci,
    },
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-neon-server.ts`,
      url: `http://localhost:${NEON_PORT}/__fake/health`,
      env: { PORT: String(NEON_PORT) },
      reuseExistingServer: !ci,
    },
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-github-server.ts`,
      url: `${githubURL}/__fake/health`,
      // It checks signatures with the pair the app was given.
      env: {
        PORT: String(GITHUB_PORT),
        FAKE_GITHUB_PRIVATE_KEY: GITHUB_APP_PRIVATE_KEY,
      },
      reuseExistingServer: !ci,
    },
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-link-server.ts`,
      url: `http://127.0.0.1:${LINK_PORT}/__fake/health`,
      env: { PORT: String(LINK_PORT) },
      reuseExistingServer: !ci,
    },
    ...(withMessages
      ? [
          {
            command: `pnpm --dir workers/messages run dev --port ${MESSAGES_PORT} --inspector-port 0 --persist-to "${process.env.MESSAGES_STATE}" --var LINK_TEST_ADDRESS:127.0.0.1:${LINK_PORT}`,
            url: `${messagesURL}/v1/status`,
            reuseExistingServer: false,
          },
        ]
      : []),
    {
      // CI runs the build command before e2e, so it only starts the server.
      command: ci
        ? `pnpm start --port ${PORT}`
        : `pnpm build && pnpm start --port ${PORT}`,
      url: baseURL,
      env: { ...E2E_ENV, ...SERVER_ENV },
      // Never one already running: there's no telling which database it's on.
      reuseExistingServer: false,
      // Locally the command builds first, which can take longer than CI's start
      // on a busy computer. Timing out there leaves the server running and the
      // run never ends.
      timeout: ci ? 240_000 : 900_000,
    },
    {
      command: `pnpm start --port ${OFF_PORT}`,
      url: offURL,
      env: {
        ...E2E_ENV,
        ...SERVER_ENV,
        BETTER_AUTH_URL: offURL,
        APP_SWITCHES: "off",
        // As before anyone has set up the account HQ sends from.
        GOOGLE_SENDING_ACCOUNT: "",
      },
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});
