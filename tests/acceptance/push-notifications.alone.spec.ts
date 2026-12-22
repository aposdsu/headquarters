import type { Browser, Page } from "@playwright/test";
import { expect, test } from "../support/test";
import {
  addDevice,
  devicesOf,
  kept,
  stubPush,
  subscribeBrowser,
  workerReady,
} from "./push-notifications-helpers";
import { expectHome } from "./google-sign-in-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import {
  configure,
  emailedCode,
  enterCode,
  finishAuthenticatorSetup,
  makeMember,
  memberBrowser,
  saveBackupCodes,
  setUpFromAccount,
  setupHeading,
  submitPassword,
  type Kinds,
  type Level,
} from "./two-step-sign-in-helpers";

// Push on a device where its member sets up two-step sign-in, or signs out
// from the required setup page. These save the chapter-wide two-step settings,
// so they run apart from every other spec and put the settings back.

needsDatabase();
test.setTimeout(120_000);

/**
 * With the two-step settings as asked, runs `body` in a browser of the
 * member's own, which has push turned on for it and for one other device.
 */
async function withMember(
  { page, browser, base }: { page: Page; browser: Browser; base: string },
  want: { everyone: Level; kinds: Kinds },
  body: (m: {
    page: Page;
    email: string;
    device: string;
    other: string;
  }) => Promise<void>,
) {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, want);
    try {
      const own = await memberBrowser(browser, page, base);
      const device = await stubPush(own.page);
      await addDevice(member.email, device);
      const other = await addDevice(member.email);
      await own.page.goto("/");
      await subscribeBrowser(own.page);
      await body({
        page: own.page,
        email: member.email,
        device: device.endpoint,
        other: other.endpoint,
      });
      await own.context.close();
    } finally {
      await restore();
    }
  });
}

const APP: Kinds = { authenticator: true, email: false };
const EMAIL: Kinds = { authenticator: false, email: true };

test("Confirm signing out from the required two-step setup page turns off push on this device, in HQ and in the browser", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await withMember(
    { page, browser, base: baseURL! },
    { everyone: "Required", kinds: APP },
    async (m) => {
      await submitPassword(m.page, m.email);
      await expect(setupHeading(m.page)).toBeVisible();
      await workerReady(m.page);
      await click(m.page.getByRole("button", { name: "Sign out" }));
      await expect(
        m.page.getByLabel("Password", { exact: true }),
      ).toBeVisible();
      await expect.poll(() => devicesOf(m.email)).toEqual([m.other]);
      await expect.poll(() => kept(m.page, "test-subscribed")).toBe(null);
      await shot(m.page, info, "setup-sign-out");
    },
  );
});

test("Confirm finishing required two-step setup with an emailed code keeps push on this device and turns it off on the others", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await withMember(
    { page, browser, base: baseURL! },
    { everyone: "Required", kinds: EMAIL },
    async (m) => {
      await submitPassword(m.page, m.email);
      await expect(setupHeading(m.page)).toBeVisible();
      await workerReady(m.page);
      await enterCode(m.page, await emailedCode(m.email));
      await saveBackupCodes(m.page);
      await expect.poll(() => devicesOf(m.email)).toEqual([m.device]);
      expect(await kept(m.page, "test-subscribed")).not.toBe(null);
      await shot(m.page, info, "setup-keeps-push");
    },
  );
});

test("Confirm setting up an authenticator app from Settings keeps push on this device and turns it off on the others", async ({
  page,
  browser,
  baseURL,
}) => {
  await withMember(
    { page, browser, base: baseURL! },
    { everyone: "Optional", kinds: APP },
    async (m) => {
      await submitPassword(m.page, m.email);
      await expectHome(m.page);
      await workerReady(m.page);
      await setUpFromAccount(m.page);
      await expect.poll(() => devicesOf(m.email)).toEqual([m.device]);
      expect(await kept(m.page, "test-subscribed")).not.toBe(null);
    },
  );
});

test("Confirm finishing required two-step setup with an authenticator app keeps push on this device and turns it off on the others", async ({
  page,
  browser,
  baseURL,
}) => {
  await withMember(
    { page, browser, base: baseURL! },
    { everyone: "Required", kinds: APP },
    async (m) => {
      await submitPassword(m.page, m.email);
      await expect(setupHeading(m.page)).toBeVisible();
      await workerReady(m.page);
      await finishAuthenticatorSetup(m.page);
      await expect.poll(() => devicesOf(m.email)).toEqual([m.device]);
      expect(await kept(m.page, "test-subscribed")).not.toBe(null);
    },
  );
});
