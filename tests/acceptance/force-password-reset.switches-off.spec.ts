import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { grantOnly } from "./invitations-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";
import { click, needsDatabase } from "./shell-helpers";

// With the force-password-reset switch off (second server, port 3101, which
// has every switch off except where a spec says otherwise), a member's profile
// has no "More actions" menu entry for it. The roster switch is off on that
// server too, so the profile itself answers not found; the action answering
// not found is in force-password-reset.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no menu entry or link offers Force password reset while the force-password-reset switch is off, for an officer who has the permission", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember({ lastName: `Off${t}`, signIn: true });
  await grantOnly(officer.id, "force-a-password-reset");
  await grantRoster(officer.id);
  const email = `off-${t}@example.test`;
  const { id: accountId } = await createAccount(getDb(), {
    email,
    password: "a-long-made-up-password-for-tests",
    name: `Pat Target${t}`,
  });
  const [target] = await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName: `Target${t}`, email, accountId })
    .returning({ id: members.id });

  await signIn(context, officer.email);
  for (const path of [`/members/${target!.id}`, "/", "/settings"]) {
    await page.goto(path);
    const more = page.getByRole("button", { name: "More actions" });
    if (await more.count()) await click(more.first());
    await expect(
      page.getByRole("menuitem", { name: /Force password reset/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Force password reset/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Force password reset/ }),
    ).toHaveCount(0);
  }
});

test("Confirm the Set a new password page for a forced reset answers not found while the force-password-reset switch is off, for a signed-out visitor", async ({
  page,
}) => {
  const res = await page.goto("/reset-required");
  expect(res?.status()).toBe(404);
  await expect(
    page.getByRole("heading", { name: "Set a new password" }),
  ).toHaveCount(0);
});
