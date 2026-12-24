import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { pushSubscriptions } from "../../server/db/schema.ts";
import { isUsable } from "../../server/notifications/push-refusals.ts";
import { checkAccessibility, expect } from "../support/test";
import { setAccess } from "../support/google-accounts";
import {
  BROKEN_TEXT,
  queueWaiting,
  seedConnection,
} from "./google-connection-helpers";
import { newDevice } from "./push-notifications-helpers";
import { makeMember, tag } from "./roster-helpers";
import { setBackups, signInMember, test } from "./system-page-helpers";
import { shot } from "./shell-helpers";

// The System page while HQ's Google accounts are disconnected or lack a
// permission, or a device has push on with another key. The first two put a
// warning on every admin's pages and the last adds to what needs a look, so
// these run apart from all other specs. The rest of the page is in
// system-page.spec.ts.

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

test("Confirm disconnected Google accounts show when access ended and what's waiting, and tell an admin who can fix it", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await seedConnection("sending", true);
  await seedConnection("calendar", true);
  await queueWaiting("sending", 3);
  await queueWaiting("calendar", 2);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const google = box(page, "Google accounts");
  await expect(google.getByText("Disconnected", { exact: true })).toHaveCount(
    2,
  );
  await expect(google.getByText(BROKEN_TEXT).first()).toBeVisible();
  await expect(
    google.getByText(
      /3 emails, 2 calendar changes · oldest from \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M/,
    ),
  ).toBeVisible();
  await expect(google.getByText("The system admin can fix it.")).toHaveCount(2);
  await expect(google.getByText(/pnpm google-account/)).toHaveCount(0);
  await expect(google.getByRole("link")).toHaveCount(0);
  for (const name of [
    "Sending account disconnected",
    "Calendar account disconnected",
  ])
    await expect(page.getByRole("link", { name })).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "google-disconnected");
});

test("Confirm the System page says an account without a permission the app asks for needs one, and what needs a look lists it", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await setAccess(getDb(), "sending", { refusedAt: new Date() });
  // The permission refused was the one to send: without this, only reading the
  // mailbox is assumed to be refused, and email still goes out.
  const stop = "stopped:sending:permission";
  const { $client } = getDb();
  await $client.query(
    `insert into rate_limit (id, key, count, last_request)
     values (gen_random_uuid()::text, $1, 1, $2)
     on conflict (key) do update set last_request = excluded.last_request`,
    [stop, Date.now()],
  );
  try {
    await signInMember(context, { admin: true, grant: true });
    await page.goto("/system");

    await expect(
      box(page, "Google accounts").getByText("Needs a permission", {
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("link", { name: "Sending account needs a permission" }),
    ).toHaveAttribute("href", "#google-sending");
    await checkAccessibility(page);
    await shot(page, testInfo, "google-needs-a-permission");
  } finally {
    await $client.query("delete from rate_limit where key = $1", [stop]);
  }
});

test("Confirm a device that turned push on with another key is counted in what needs a look and in the Push notifications box", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  const owner = await makeMember({ lastName: `Device${tag()}` });
  const device = newDevice();
  const publicKey = Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString(
    "base64url",
  );
  await signInMember(context, { admin: true, grant: true });
  // Other tests may have left devices with another key, which the page counts
  // too, so count those first. The app's key is read from what Notification
  // settings hands the browser.
  const settings = await page.request.get("/settings/notifications", {
    headers: { RSC: "1" },
  });
  const appKey = /"publicKey":"([\w-]+)"/.exec(await settings.text())?.[1];
  expect(appKey).toBeTruthy();
  // A device not reached for 90 days isn't counted.
  const counted = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const already = (await getDb().select().from(pushSubscriptions)).filter(
    (d) =>
      !isUsable(d, appKey!) &&
      (d.lastUsedAt ?? d.createdAt).getTime() > counted,
  ).length;
  const devices = `${(already + 1).toLocaleString("en-US")} ${already ? "devices" : "device"}`;
  await getDb()
    .insert(pushSubscriptions)
    .values({ memberId: owner.id, ...device, publicKey });
  try {
    await page.goto("/system");

    await expect(
      page.getByRole("link", {
        name: new RegExp(`Push is off on ${devices} since its key changed`),
      }),
    ).toBeVisible();
    const push = box(page, "Push notifications");
    await expect(push.getByText(devices, { exact: true })).toBeVisible();
    await expect(
      push.getByText(
        "They turned push on with another key, so push is off there.",
      ),
    ).toBeVisible();
    // "Not working" while no device at all uses the app's key, "Off" once one
    // does, and other tests may have left devices behind.
    await expect(push.getByText(/^(Off|Not working)$/)).toBeVisible();
    await expect(
      push.getByText(
        "If that was on purpose, each member turns push on again in Settings, under Notifications. If not, ask the system admin to open this page.",
      ),
    ).toBeVisible();
    await checkAccessibility(page);
    await shot(page, testInfo, "push-on-another-key");
  } finally {
    await getDb()
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, device.endpoint));
  }
});
