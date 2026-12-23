import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { expect, test } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  expectGone,
  plantDrafts,
  signInHeading,
  storedInBrowser,
} from "./sign-out-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import {
  configure,
  makeAdminMember,
  memberBrowser,
  setupHeading,
  submitPassword,
} from "./two-step-sign-in-helpers";

// Signing out from the required two-step setup screen. It makes two-step
// sign-in required for admins, a setting for the whole database, so it runs
// apart from the other specs and puts the setting back.
needsDatabase();

test.setTimeout(120_000);

test("Confirm signing out from required two-step setup removes the drafts already in the browser", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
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
        await m.goto("/");
        const [row] = await getDb()
          .select({ id: members.id })
          .from(members)
          .where(eq(members.email, admin.email));
        const typed = await plantDrafts(m, row!.id);
        await submitPassword(m, admin.email);
        await expect(setupHeading(m)).toBeVisible();
        // Signing in left them alone, so only signing out can remove them.
        for (const text of typed) {
          expect(await storedInBrowser(m)).toContain(text);
        }

        await click(m.getByRole("button", { name: "Sign out", exact: true }));
        await expect(signInHeading(m)).toBeVisible();
        await shot(m, testInfo, "two-step-setup-signed-out");
        await expectGone(m, typed);
        await context.close();
      } finally {
        await restore();
      }
    });
  } finally {
    await admin.release();
  }
});
