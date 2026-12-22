import { randomBytes, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { pushSubscriptions } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { makeMember, type Member } from "./notifications-helpers";

// Turning push on and off for a device, under Settings, then Notifications.
// The sending is in push-notifications.test.ts. A headless browser can't reach
// a real push service, so the browser's permission prompt and push manager are
// stand-ins, and the tests read the row HQ saved.

needsDatabase();

const PAGE = "/settings/notifications";
const OFF_FLASH = "Push goes to devices where you turn it on.";
const BLOCKED = "This browser blocks notifications from HQ.";
const IPHONE =
  "To get push on an iPhone or iPad, add HQ to your Home Screen and open it from there.";
const ON = /Push is on for this device\./;

const newDevice = () => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${randomUUID()}`,
  p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString(
    "base64url",
  ),
  auth: randomBytes(16).toString("base64url"),
});

/**
 * Stands in for the browser's push support. `answer` is what the member says
 * at the permission prompt. What was granted and subscribed is kept in
 * localStorage, as a browser keeps it across reloads.
 */
async function stubPush(page: Page, answer: "granted" | "denied" = "granted") {
  const device = newDevice();
  await page.addInitScript(
    ({ answer, endpoint, p256dh, auth }) => {
      const store = window.localStorage;
      const permission = () => store.getItem("test-permission") ?? "default";
      Object.defineProperty(Notification, "permission", {
        configurable: true,
        get: permission,
      });
      Notification.requestPermission = async () => {
        store.setItem("test-asked", "yes");
        store.setItem("test-permission", answer);
        return answer;
      };
      const bytes = (text: string) =>
        Uint8Array.from(
          atob(text.replaceAll("-", "+").replaceAll("_", "/")),
          (c) => c.charCodeAt(0),
        ).buffer;
      const subscription = () =>
        ({
          endpoint,
          expirationTime: null,
          getKey: (name: string) => bytes(name === "p256dh" ? p256dh : auth),
          toJSON: () => ({
            endpoint,
            expirationTime: null,
            keys: { p256dh, auth },
          }),
          unsubscribe: async () => {
            store.removeItem("test-subscribed");
            return true;
          },
        }) as unknown as PushSubscription;
      PushManager.prototype.getSubscription = async () =>
        store.getItem("test-subscribed") ? subscription() : null;
      PushManager.prototype.subscribe = async (options) => {
        store.setItem(
          "test-subscribed",
          JSON.stringify({
            visible: options?.userVisibleOnly === true,
            key: Boolean(options?.applicationServerKey),
          }),
        );
        return subscription();
      };
      PushManager.prototype.permissionState = async () =>
        permission() === "default"
          ? "prompt"
          : (permission() as PermissionState);
    },
    { answer, ...device },
  );
  return device;
}

const saved = (member: Member) =>
  getDb()
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.memberId, member.memberId));

const kept = (page: Page, key: string) =>
  page.evaluate((k) => window.localStorage.getItem(k), key);

const turnOn = (page: Page) =>
  page.getByRole("button", { name: "Turn on push for this device" });
const turnOff = (page: Page) =>
  page
    .getByRole("link", { name: "Turn it off" })
    .or(page.getByRole("button", { name: "Turn it off" }));
const status = (page: Page) => page.getByRole("main").getByText(ON);

test("Confirm turning on push and allowing it subscribes this device", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  const device = await stubPush(page);
  await signIn(context, member.email);
  await page.goto(PAGE);

  await expect(page.getByText(OFF_FLASH)).toBeVisible();
  await expect(status(page)).toHaveCount(0);
  expect(await kept(page, "test-asked"), "no prompt before the button").toBe(
    null,
  );
  await click(turnOn(page));

  await expect(
    page.getByText("Push is on for this device.").first(),
  ).toBeVisible();
  await expect.poll(() => saved(member)).toEqual([device]);
  expect(await kept(page, "test-asked")).toBe("yes");
  expect(JSON.parse((await kept(page, "test-subscribed"))!)).toEqual({
    visible: true,
    key: true,
  });
  await expect(page.getByText(OFF_FLASH)).toHaveCount(0);
  await expect(turnOn(page)).toHaveCount(0);

  await page.reload();
  await expect(status(page)).toBeVisible();
  await expect(turnOff(page)).toBeVisible();
  await expect(page.getByText(OFF_FLASH)).toHaveCount(0);
  await shot(page, info, "push-on");
});

test("Confirm Turn it off removes this device's subscription", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  await stubPush(page);
  await signIn(context, member.email);
  await page.goto(PAGE);
  await click(turnOn(page));
  await expect.poll(() => saved(member)).toHaveLength(1);

  await click(turnOff(page));
  await expect(page.getByText(OFF_FLASH)).toBeVisible();
  await expect(turnOn(page)).toBeVisible();
  await expect(status(page)).toHaveCount(0);
  await expect.poll(() => saved(member)).toEqual([]);
  await expect.poll(() => kept(page, "test-subscribed")).toBe(null);
  await shot(page, info, "push-turned-off");
});

test("Confirm a browser that blocks notifications is told so, and nothing is subscribed", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  await stubPush(page, "denied");
  await signIn(context, member.email);
  await page.goto(PAGE);
  await click(turnOn(page));

  const blocked = async () => {
    await expect(page.getByText(BLOCKED)).toBeVisible();
    await expect(
      page.getByText(
        "Allow them in the browser's site settings to get push here.",
      ),
    ).toBeVisible();
    await expect(turnOn(page)).toHaveCount(0);
  };
  await blocked();
  await page.reload();
  await blocked();
  expect(await saved(member)).toEqual([]);
  await shot(page, info, "push-blocked");
});

test.describe("on an iPhone", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });

  /** Whether HQ was opened from the Home Screen, as Safari reports it. */
  const homeScreen = (page: Page, installed: boolean) =>
    page.addInitScript((installed) => {
      Object.defineProperty(navigator, "platform", { get: () => "iPhone" });
      Object.defineProperty(navigator, "standalone", { get: () => installed });
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        const list = real(query);
        if (query.includes("display-mode: standalone"))
          Object.defineProperty(list, "matches", { get: () => installed });
        return list;
      };
      // Safari only offers push to a Home Screen app.
      if (!installed) {
        Reflect.deleteProperty(window, "PushManager");
        Reflect.deleteProperty(window, "Notification");
      }
    }, installed);

  test("Confirm an iPhone without HQ on its Home Screen is told to add it first, with a link to how", async ({
    context,
    page,
  }, info) => {
    const member = await makeMember();
    await homeScreen(page, false);
    await signIn(context, member.email);
    await page.goto(PAGE);

    await expect(page.getByText(IPHONE)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "How to add HQ" }),
    ).toHaveAttribute("href", "/help#home-screen");
    await expect(turnOn(page)).toHaveCount(0);
    await expect(page.getByText(BLOCKED)).toHaveCount(0);
    await shot(page, info, "push-iphone-not-installed");
  });

  test("Confirm a member with HQ installed on an iPhone can turn on push", async ({
    context,
    page,
  }) => {
    const member = await makeMember();
    const device = await stubPush(page);
    await homeScreen(page, true);
    await signIn(context, member.email);
    await page.goto(PAGE);

    await expect(page.getByText(IPHONE)).toHaveCount(0);
    await click(turnOn(page));
    await expect.poll(() => saved(member)).toEqual([device]);
  });
});

test("Confirm Settings says whether push is on for this device", async ({
  context,
  page,
}, info) => {
  // Only phones and tablets list the groups with their summary lines.
  test.skip(!isPhone(page), "desktop's Settings shows no summary lines");
  const member = await makeMember();
  await stubPush(page);
  await signIn(context, member.email);
  const link = page
    .getByRole("main")
    .getByRole("link", { name: /^Notifications/ });

  await page.goto("/settings");
  await expect(link).toContainText("Push is off for this device");

  await page.goto(PAGE);
  await click(turnOn(page));
  await expect.poll(() => saved(member)).toHaveLength(1);
  await page.goto("/settings");
  await expect(link).toContainText("Push is on for this device");
  await shot(page, info, "settings-push-summary");
});
