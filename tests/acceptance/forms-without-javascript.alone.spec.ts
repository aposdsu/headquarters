// The required two-step setup with JavaScript off and on. It shows only under
// the chapter-wide setting that requires setup, so this runs apart from the
// other specs.
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  NOTES,
  expectNoNote,
  expectNoteAboveForm,
  withoutJavaScript,
} from "./forms-without-javascript-helpers";
import { expectHome } from "./google-sign-in-helpers";
import { needsDatabase, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import {
  configure,
  enterCode,
  makeAdminMember,
  memberBrowser,
  readKey,
  saveBackupCodes,
  setupHeading,
  totp,
} from "./two-step-sign-in-helpers";

needsDatabase();
test.setTimeout(120_000);

const verifyButton = (page: Page) =>
  page.getByRole("button", { name: "Verify" });

/**
 * Requires two-step setup of admins, and runs `body` with a new admin and a way
 * to open the setup page signed in as them. Puts the setting back.
 */
async function whenSetupIsRequired(
  page: Page,
  body: (
    open: (context: BrowserContext, m: Page) => Promise<void>,
  ) => Promise<void>,
) {
  const admin = await makeAdminMember();
  try {
    await asSystemAdmin(page, async () => {
      const { restore } = await configure(page, {
        everyone: "Off",
        admins: "Required",
        kinds: { authenticator: true, email: false },
      });
      try {
        await body(async (context, m) => {
          // A session made directly: signing in by the form needs scripts.
          await signIn(context, admin.email);
          await m.goto("/two-step/setup");
          await expect(setupHeading(m)).toBeVisible();
        });
      } finally {
        await restore();
      }
    });
  } finally {
    await admin.release();
  }
}

test("Confirm without JavaScript the required two-step setup says above its form that it needs JavaScript", async ({
  page,
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  await whenSetupIsRequired(page, async (open) => {
    const off = await withoutJavaScript(browser, baseURL, viewport);
    try {
      await open(off.context, off.page);
      await expectNoteAboveForm(
        off.page,
        verifyButton(off.page),
        NOTES.twoStepSetup,
      );
      await shot(off.page, testInfo, "without javascript two-step setup");
    } finally {
      await off.context.close();
    }
  });
});

test("Confirm with JavaScript the required two-step setup shows no note and can still be finished", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await whenSetupIsRequired(page, async (open) => {
    const { context, page: m } = await memberBrowser(browser, page, baseURL!);
    try {
      await open(context, m);
      await expect(verifyButton(m)).toBeVisible();
      await expectNoNote(m);
      await shot(m, testInfo, "with javascript two-step setup");
      await enterCode(m, totp(await readKey(m)));
      await expect(
        m.getByRole("heading", { name: "Save your backup codes" }),
      ).toBeVisible();
      await expectNoNote(m);
      await saveBackupCodes(m);
      await expectHome(m);
    } finally {
      await context.close();
    }
  });
});
