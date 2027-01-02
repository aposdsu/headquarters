import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { pushSubscriptions } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, openMenu, shot } from "./shell-helpers";
import { makeMember, type Member } from "./notifications-helpers";
import {
  PASSWORD,
  makeMember as makePasswordMember,
} from "./google-sign-in-helpers";
import {
  OFF_FLASH,
  PAGE,
  addDevice,
  devicesOf,
  kept,
  stubPush,
  turnOn,
  workerReady,
} from "./push-notifications-helpers";
import { expectGone, plantDrafts, storedInBrowser } from "./sign-out-helpers";

// Turning push on and off for a device, under Settings, then Notifications.
// Also here: what only a browser can show when a member signs out or changes
// their password. The sending, and what each way of signing a device out removes,
// are in push-notifications.test.ts. The stand-ins for the browser's push support
// are in push-notifications-helpers.ts.

needsDatabase();

const BLOCKED = "This browser blocks notifications from APO App.";
const IPHONE =
  "To get push on an iPhone or iPad, add APO App to your Home Screen and open it from there.";
const ON = /Push is on for this device\./;

const saved = (member: Member) =>
  getDb()
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.memberId, member.memberId));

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

// A push service that isn't ready on a browser's first use rejects subscribing.
const COULD_NOT_SAVE = "Couldn't save. Try again.";

test("Confirm the first tap on Turn on push works when the push service rejects the first attempt with an AbortError", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  const device = await stubPush(page, "granted", {
    name: "AbortError",
    times: 1,
  });
  await signIn(context, member.email);
  await page.goto(PAGE);
  await click(turnOn(page));

  await expect(
    page.getByText("Push is on for this device.").first(),
  ).toBeVisible();
  await expect(page.getByText(COULD_NOT_SAVE)).toHaveCount(0);
  await expect.poll(() => saved(member)).toEqual([device]);
  await shot(page, info, "push-on-after-transient-error");
});

// Guards existing behaviour: passes before the fix, not needed to prove it.
test("Confirm push is not turned on, and the member is told, when the push service always rejects with an AbortError", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  await stubPush(page, "granted", { name: "AbortError" });
  await signIn(context, member.email);
  await page.goto(PAGE);
  await click(turnOn(page));

  await expect(page.getByText(COULD_NOT_SAVE).first()).toBeVisible();
  await expect(status(page)).toHaveCount(0);
  expect(await saved(member)).toEqual([]);
  await shot(page, info, "push-failed-after-abort-errors");
});

// Guards existing behaviour: passes before the fix, not needed to prove it.
test("Confirm an error that isn't transient is not retried", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  await stubPush(page, "granted", { name: "NotAllowedError" });
  await signIn(context, member.email);
  await page.goto(PAGE);
  await click(turnOn(page));

  await expect(page.getByText(COULD_NOT_SAVE).first()).toBeVisible();
  // Any retry has finished by the time the error shows.
  expect(await kept(page, "test-subscribe-calls")).toBe("1");
  expect(await saved(member)).toEqual([]);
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
      page.getByRole("link", { name: "How to add APO App" }),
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

// --- signing out ------------------------------------------------------------

const COULD_NOT = "Couldn't sign out. Check your connection and try again.";

/** Signs the member in with push turned on here and on one other device. */
async function onWithPush(page: Page) {
  const member = await makeMember();
  const device = await stubPush(page);
  const other = await addDevice(member.email);
  await signIn(page.context(), member.email);
  await page.goto(PAGE);
  await click(turnOn(page));
  await expect
    .poll(() => devicesOf(member.email))
    .toEqual([device.endpoint, other.endpoint].sort());
  await workerReady(page);
  return { member, device, other };
}

async function signOutFromAccountMenu(page: Page) {
  await click(page.getByRole("button", { name: /Nia / }).first());
  await click(page.getByRole("menuitem", { name: "Sign out" }));
}

async function signOutFromPhoneMenu(page: Page) {
  // A page below the top level has a back link where the menu button is, so go
  // to Home first. That loads the app again, so wait for its service worker.
  await page.goto("/");
  await workerReady(page);
  const menu = await openMenu(page);
  await click(menu.getByRole("button", { name: "Sign out" }));
}

const signedOut = (page: Page) =>
  expect(page.getByLabel("Password", { exact: true })).toBeVisible({
    timeout: 25_000,
  });

for (const [menu, signOut] of [
  ["account menu", signOutFromAccountMenu],
  ["phone menu", signOutFromPhoneMenu],
] as const) {
  test(`Confirm signing out from the ${menu} turns off push on this device, in HQ and in the browser, and clears drafts, and push can be turned on again`, async ({
    context,
    page,
  }, info) => {
    test.skip(
      menu === "phone menu" && !isPhone(page),
      "only phones have the phone menu",
    );
    const { member, device, other } = await onWithPush(page);
    const typed = await plantDrafts(page, member.memberId);

    await signOut(page);
    await signedOut(page);
    await expect.poll(() => devicesOf(member.email)).toEqual([other.endpoint]);
    await expect.poll(() => kept(page, "test-subscribed")).toBe(null);
    await expectGone(page, typed);

    await signIn(context, member.email);
    await page.goto(PAGE);
    await expect(page.getByText(OFF_FLASH)).toBeVisible();
    await click(turnOn(page));
    await expect
      .poll(() => devicesOf(member.email))
      .toEqual([device.endpoint, other.endpoint].sort());
    await shot(page, info, "push-on-again-after-sign-out");
  });
}

test("Confirm a failed sign-out leaves push on and drafts kept, and signing out once it works turns push off and clears them", async ({
  page,
}, info) => {
  const { member, device, other } = await onWithPush(page);
  const both = [device.endpoint, other.endpoint].sort();
  const typed = await plantDrafts(page, member.memberId);

  await page.route("**/api/auth/sign-out", (route) => route.abort());
  await signOutFromAccountMenu(page);
  await expect(page.getByText(COULD_NOT)).toBeVisible();
  await page.goto(PAGE);
  await expect(status(page)).toBeVisible();
  expect(await kept(page, "test-subscribed")).not.toBe(null);
  expect(await devicesOf(member.email)).toEqual(both);
  for (const text of typed) {
    expect(await storedInBrowser(page)).toContain(text);
  }
  await shot(page, info, "push-still-on-after-failed-sign-out");

  await page.unroute("**/api/auth/sign-out");
  await workerReady(page);
  await signOutFromAccountMenu(page);
  await signedOut(page);
  await expect.poll(() => devicesOf(member.email)).toEqual([other.endpoint]);
  await expect.poll(() => kept(page, "test-subscribed")).toBe(null);
  await expectGone(page, typed);
});

// Letting go of the subscription in the browser can go wrong on its own.
for (const trouble of ["fails", "never answers"] as const) {
  test(`Confirm signing out when ending push in the browser ${trouble} still reaches sign-in, clears drafts and removes the device from HQ`, async ({
    page,
  }) => {
    // Room for HQ to give up on a browser that doesn't answer.
    test.setTimeout(60_000);
    const { member, other } = await onWithPush(page);
    await page.addInitScript((trouble) => {
      const real = PushManager.prototype.getSubscription;
      PushManager.prototype.getSubscription = async function () {
        const current = await real.call(this);
        if (current)
          current.unsubscribe = () => {
            window.localStorage.setItem("test-unsubscribe-tried", "yes");
            return trouble === "fails"
              ? Promise.reject(new Error("The push service said no."))
              : new Promise<never>(() => {});
          };
        return current;
      };
    }, trouble);
    // A full load, so the page runs with the browser in trouble.
    await page.goto(PAGE);
    await expect(status(page)).toBeVisible();
    await workerReady(page);
    const typed = await plantDrafts(page, member.memberId);

    await signOutFromAccountMenu(page);
    await signedOut(page);
    expect(await kept(page, "test-unsubscribe-tried")).toBe("yes");
    await expectGone(page, typed);
    await expect.poll(() => devicesOf(member.email)).toEqual([other.endpoint]);
  });
}

test("Confirm a member with push off on this device signs out as before, and their other device keeps push", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  await stubPush(page);
  const other = await addDevice(member.email);
  await signIn(context, member.email);
  await page.goto(PAGE);
  await expect(turnOn(page)).toBeVisible();

  await signOutFromAccountMenu(page);
  await signedOut(page);
  expect(await devicesOf(member.email)).toEqual([other.endpoint]);
});

// What the browser does when asked about its subscription.
for (const trouble of [
  "has no push support",
  "never answers",
  "fails",
] as const) {
  test(`Confirm a browser that ${trouble} still signs out, removing no device`, async ({
    context,
    page,
  }) => {
    // Room for HQ to give up on a browser that doesn't answer.
    test.setTimeout(60_000);
    const member = await makeMember();
    await stubPush(page);
    const other = await addDevice(member.email);
    await page.addInitScript((trouble) => {
      if (trouble === "has no push support") {
        Reflect.deleteProperty(window, "PushManager");
        Reflect.deleteProperty(window, "Notification");
        Reflect.deleteProperty(Navigator.prototype, "serviceWorker");
        return;
      }
      PushManager.prototype.getSubscription =
        trouble === "fails"
          ? () => Promise.reject(new Error("no answer"))
          : () => new Promise<never>(() => {});
    }, trouble);
    await signIn(context, member.email);
    await page.goto("/settings");

    await signOutFromAccountMenu(page);
    await signedOut(page);
    expect(await devicesOf(member.email)).toEqual([other.endpoint]);
  });
}

test("Confirm changing the password keeps push on this device and turns it off on the others", async ({
  context,
  page,
}, info) => {
  const member = await makePasswordMember({ password: true });
  const device = await stubPush(page);
  await addDevice(member.email);
  // Password changes are limited per client address.
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
  await signIn(context, member.email);
  await page.goto(PAGE);
  await click(turnOn(page));
  await expect.poll(() => devicesOf(member.email)).toHaveLength(2);

  await page.goto("/settings/account/password");
  await workerReady(page);
  await page.getByLabel("Current password").fill(PASSWORD);
  await page
    .getByLabel("New password", { exact: true })
    .fill(`${PASSWORD}-new`);
  await page.getByLabel("Confirm new password").fill(`${PASSWORD}-new`);
  await click(page.getByRole("button", { name: "Change password" }));
  await expect(
    page.getByText(
      "Password changed. You're signed out on your other devices.",
    ),
  ).toBeVisible();

  await expect.poll(() => devicesOf(member.email)).toEqual([device.endpoint]);
  await page.goto(PAGE);
  await expect(status(page)).toBeVisible();
  await shot(page, info, "push-kept-after-password-change");
});
