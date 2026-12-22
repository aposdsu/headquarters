// The two-step code entered before the page's scripts have loaded. The code
// step shown while setting up two-step sign-in is the one that arrives with the
// page, so this needs the chapter-wide setting that requires setup, and runs
// apart from the other specs.
import { expect, test } from "../support/test";
import { pressEarly } from "./early-press-helpers";
import { needsDatabase } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import {
  configure,
  makeAdminMember,
  memberBrowser,
  readKey,
  setupHeading,
  submitPassword,
  totp,
} from "./two-step-sign-in-helpers";

needsDatabase();
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

test("Confirm Verify on the two-step setup, pressed before the page's scripts load, checks the code once", async ({
  page,
  browser,
  baseURL,
}) => {
  const admin = await makeAdminMember();
  try {
    await asSystemAdmin(page, async () => {
      const { restore } = await configure(page, {
        everyone: "Off",
        admins: "Required",
        kinds: { authenticator: true, email: false },
      });
      try {
        const { page: m, context } = await memberBrowser(
          browser,
          page,
          baseURL!,
        );
        try {
          await submitPassword(m, admin.email);
          await expect(setupHeading(m)).toBeVisible();
          // A second tab, whose scripts can be held from its first request.
          const slow = await context.newPage();
          let code = "";
          const press = await pressEarly(slow, {
            path: "/two-step/setup",
            button: slow.getByRole("button", { name: "Verify" }),
            fill: async () => {
              code = totp(await readKey(slow));
              await slow.getByLabel("Code", { exact: true }).fill(code);
            },
          });
          await expect(
            slow.getByRole("heading", { name: "Save your backup codes" }),
          ).toBeVisible();
          expect(press.sent(code)).toHaveLength(1);
          expect(press.pagePosts()).toHaveLength(0);
        } finally {
          await context.close();
        }
      } finally {
        await restore();
      }
    });
  } finally {
    await admin.release();
  }
});
