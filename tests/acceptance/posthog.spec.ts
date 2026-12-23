import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { makeMember } from "./notifications-helpers";

// What the browser sends PostHog, with the real library and the test standing
// in for PostHog: nothing leaves this computer.
//
// "Record my visits", on Settings, then Privacy (/settings/privacy). That the
// stored setting stops the recording is in posthog.test.ts, since nothing
// records outside the live site. Each test makes its own member.

needsDatabase();

const PAGE = "/settings/privacy";

const record = (page: Page) =>
  page.getByRole("switch", { name: "Record my visits" });

async function stored(email: string) {
  const [account] = await getDb()
    .select({ on: accounts.recordVisits })
    .from(accounts)
    .where(eq(accounts.email, email));
  return account!.on;
}

test("Confirm Record my visits is on to start, and turning it off is saved and can be turned on again", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto(PAGE);

  await expect(record(page)).toBeChecked();
  await expect(page.getByText(/HQ records how members use it/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Privacy notice" }),
  ).toHaveAttribute("href", "/privacy");
  await shot(page, info, "record-my-visits-on");

  await click(record(page));
  await expect(record(page)).not.toBeChecked();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your visits aren.t recorded\./)).toBeVisible();
  await expect.poll(() => stored(m.email)).toBe(false);
  await page.reload();
  await expect(record(page)).not.toBeChecked();
  await shot(page, info, "record-my-visits-off");

  await click(record(page));
  await expect(record(page)).toBeChecked();
  await expect.poll(() => stored(m.email)).toBe(true);
});

test("Confirm Settings opens Privacy, and the phone's list says whether visits are recorded", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto("/settings");
  const link = page
    .getByRole("main")
    .getByRole("link", { name: /^Privacy(?! notice)/ });
  if (isPhone(page))
    await expect(link).toContainText("Recording your visits is on");
  await click(link);
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));

  await click(record(page));
  await expect.poll(() => stored(m.email)).toBe(false);
  if (isPhone(page)) {
    await page.goto("/settings");
    await expect(link).toContainText("Recording your visits is off");
  }
});

/** Every string in what was sent, with the parts the library packs unpacked. */
function strings(value: unknown): string[] {
  if (typeof value === "string") {
    if (!value.startsWith("\x1f\x8b")) return [value];
    return strings(
      JSON.parse(gunzipSync(Buffer.from(value, "latin1")).toString()),
    );
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => [
    key,
    ...strings(item),
  ]);
}

/** Answers in PostHog's place, and keeps what it was sent. */
async function standInForPostHog(page: Page): Promise<string[]> {
  const sent: string[] = [];
  const headers = { "access-control-allow-origin": "*" };
  await page.route(/^https:\/\/[\w-]+(\.i)?\.posthog\.com\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    sent.push(url.href);
    const script = join("node_modules/posthog-js/dist", basename(url.pathname));
    if (url.pathname.endsWith(".js") && existsSync(script))
      return route.fulfill({ path: script, headers });
    const body = request.postDataBuffer();
    if (body) {
      const text = (
        body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body
      ).toString();
      sent.push(...strings(JSON.parse(text)));
    }
    return route.fulfill({
      headers,
      json: url.pathname.endsWith("/config")
        ? {
            supportedCompression: ["gzip-js"],
            hasFeatureFlags: false,
            autocaptureExceptions: true,
            heatmaps: true,
            capturePerformance: { network_timing: true, web_vitals: false },
            sessionRecording: {
              endpoint: "/s/",
              consoleLogRecordingEnabled: true,
            },
          }
        : {},
    });
  });
  return sent;
}

test("Confirm nothing a member typed, no name, id or link of theirs reaches PostHog from a page view, a tap, an error or a recording", async ({
  page,
}) => {
  const sent = await standInForPostHog(page);
  await page.goto("/test/posthog?q=jordan-typed&token=jordan-secret");
  await expect(page.getByRole("status")).toHaveText("Started");
  await click(page.getByRole("button", { name: "Remove Jordan Lee" }));
  await page.getByLabel("Search").fill("jordan again");
  await click(page.getByRole("button", { name: "Cause an error" }));

  for (const event of ["$pageview", "$autocapture", "$exception", "$snapshot"])
    await expect
      .poll(() => sent.includes(event), { message: event, timeout: 20_000 })
      .toBe(true);
  // The recording holds the page itself, not only its size.
  await expect
    .poll(() => sent.includes("viewBox") || sent.includes("tagName"), {
      timeout: 20_000,
    })
    .toBe(true);
  expect(sent.some((s) => s.endsWith("/test/posthog"))).toBe(true);
  for (const secret of [/jordan/i, /5d1c0a52/])
    expect(sent.filter((s) => secret.test(s))).toEqual([]);
});
