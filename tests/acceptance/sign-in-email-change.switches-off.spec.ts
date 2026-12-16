import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { tag } from "./roster-helpers";
import { makeChanger, makeWithPassword } from "./sign-in-email-change-helpers";
import { click, needsDatabase } from "./shell-helpers";

// With the force-password-reset switch off (second server, port 3101), a
// member's profile has no "Change sign-in email…" entry for an officer who has
// the permission. The roster switch is off on that server too, so the profile
// itself may answer not found; either way nothing offers the change. The
// action answering not found is in sign-in-email-change.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no menu entry or link offers Change sign-in email while the force-password-reset switch is off, for an officer who has the permission", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeChanger(t);
  const m = await makeWithPassword(`Off${t}`);
  await signIn(context, officer.email);
  for (const path of [`/members/${m.id}`, "/", "/settings"]) {
    await page.goto(path);
    const more = page.getByRole("button", { name: "More actions" });
    if (await more.count()) await click(more.first());
    await expect(
      page.getByRole("menuitem", { name: /Change sign-in email/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Change sign-in email/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Change sign-in email/ }),
    ).toHaveCount(0);
  }
});
