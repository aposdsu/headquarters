import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  googleConnections,
  pushSubscriptions,
} from "../../server/db/schema.ts";
import { isUsable } from "../../server/notifications/push-refusals.ts";
import { checkAccessibility, expect } from "../support/test";
import {
  BROKEN_TEXT,
  OTHER_KEY,
  UNREADABLE,
  queueWaiting,
  saveConnection,
  seedConnection,
  setAddresses,
} from "./google-connection-helpers";
import { newDevice } from "./push-notifications-helpers";
import { makeMember, tag } from "./roster-helpers";
import { setBackups, signInMember, test } from "./system-page-helpers";
import { shot } from "./shell-helpers";

// The System page while HQ's Google accounts are disconnected or connected as
// the wrong account, or a device has push on with another key. The first two put
// a warning on every admin's pages and the last adds to what needs a look, so
// these run apart from all other specs. The rest of the page is in
// system-page.spec.ts.

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

test("Confirm disconnected Google accounts show when access ended and what's waiting, with a link for an admin to reconnect", async ({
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

  const google = box(page, "Google connection");
  await expect(google.getByText("Disconnected", { exact: true })).toHaveCount(
    2,
  );
  await expect(google.getByText(BROKEN_TEXT).first()).toBeVisible();
  await expect(
    google.getByText(
      /3 emails, 2 calendar changes · oldest from \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M/,
    ),
  ).toBeVisible();
  await expect(
    google.getByRole("link", { name: "Google connection" }),
  ).toHaveAttribute("href", "/settings/chapter/google");
  for (const name of [
    "Sending account disconnected",
    "Calendar account disconnected",
  ])
    await expect(page.getByRole("link", { name })).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "google-disconnected");
});

test("Confirm Google accounts connected as the wrong account are listed in what needs a look as something to act on, each linking to its row", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  const db = getDb();
  const files = eq(chapterSettings.name, "filesEmail");
  const before = await db.select().from(chapterSettings).where(files);
  try {
    await setBackups([30]);
    await db
      .insert(chapterSettings)
      .values({ name: "filesEmail", value: "files@example.test" })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: "files@example.test" },
      });
    for (const account of ["sending", "calendar", "files"] as const)
      await saveConnection(account, `someone-else-${account}@example.test`);
    await signInMember(context, { admin: true, grant: true });
    await page.goto("/system");

    await expect(
      box(page, "Google connection").getByText("Wrong account", {
        exact: true,
      }),
    ).toHaveCount(3);
    // Only a summary with something to act on now is announced as an alert.
    const summary = page.getByRole("alert").filter({ hasText: /need/ });
    for (const [name, row] of [
      ["Sending account connected as the wrong account", "sending"],
      ["Calendar account connected as the wrong account", "calendar"],
      ["Files account connected as the wrong account", "files"],
    ] as const)
      await expect(
        summary.getByRole("link", { name, exact: true }),
      ).toHaveAttribute("href", `#google-${row}`);
    await checkAccessibility(page);
    await shot(page, testInfo, "google-wrong-account");
  } finally {
    await db.delete(chapterSettings).where(files);
    if (before.length) await db.insert(chapterSettings).values(before);
  }
});

test("Confirm the System page says an account with no address is not set up, and one with an address is not connected", async ({
  page,
  context,
  shared,
}) => {
  void shared;
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");
  const google = box(page, "Google connection");
  const words = (text: string) => google.getByText(text, { exact: true });

  // The sending and calendar addresses are saved, the files one isn't.
  await expect(words("Not connected")).toHaveCount(2);
  await expect(words("Not set up")).toHaveCount(1);
  await expect(words("No address yet.")).toHaveCount(1);

  await setAddresses(false);
  await page.reload();
  await expect(words("Not set up")).toHaveCount(3);
  await expect(words("No address yet.")).toHaveCount(3);
  await expect(words("Not connected")).toHaveCount(0);
});

test("Confirm the System page says an account without a permission the app asks for needs reconnecting", async ({
  page,
  context,
  shared,
}) => {
  void shared;
  // Saved with fewer permissions than the app asks for.
  await seedConnection("calendar", false);
  await getDb()
    .update(googleConnections)
    .set({
      scopes: ["https://www.googleapis.com/auth/calendar.app.created"],
    })
    .where(eq(googleConnections.account, "calendar"));
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");
  await expect(
    box(page, "Google connection").getByText("Needs reconnecting", {
      exact: true,
    }),
  ).toHaveCount(1);
});

test("Confirm the System page says an account's saved sign-in doesn't work when the app can't read it", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await saveConnection("sending", "notifications@example.test", OTHER_KEY);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const google = box(page, "Google connection");
  await expect(google.getByText("Disconnected", { exact: true })).toHaveCount(
    1,
  );
  await expect(google.getByText(UNREADABLE)).toBeVisible();
  await expect(google.getByText(/Google ended/)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Sending account disconnected" }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "google-unreadable");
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
