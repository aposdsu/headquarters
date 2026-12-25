import { randomUUID } from "node:crypto";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { makeMember } from "./roster-helpers";
import { shot } from "./shell-helpers";
import { asSystemAdmin, test, withoutAdmins } from "./system-page-helpers";

/**
 * Runs `body` with nobody pickable as an admin: no member has an HQ account, as
 * in a new copy before anyone is added. Emptying the members table would break
 * every other row that points at one, so this takes each member's sign-in link
 * off for the length of `body` and puts every one back afterwards, failed or not.
 */
async function withoutPickableMembers(body: () => Promise<void>) {
  const { $client } = getDb();
  const saved = (
    await $client.query(
      "select id, account_id from members where account_id is not null",
    )
  ).rows as { id: string; account_id: string }[];
  try {
    await $client.query(
      "update members set account_id = null where account_id is not null",
    );
    await body();
  } finally {
    for (const row of saved)
      await $client.query("update members set account_id = $2 where id = $1", [
        row.id,
        row.account_id,
      ]);
  }
}

// Admins in a new copy of the app, where nobody holds the admin role yet. The
// role is chapter-wide, so this runs apart from every spec that reads it.

test("Confirm Admins with no members yet says No admins yet, has no Add an admin in its header and none of the boxes below, and offers nothing that sends an invitation", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await withoutAdmins(() =>
    withoutPickableMembers(() =>
      asSystemAdmin(page, async () => {
        await page.goto("/system/admins");
        const main = page.getByRole("main");
        await expect(
          main.getByRole("heading", { level: 1, name: "Admins" }),
        ).toBeVisible();
        await expect(
          main.getByText("No admins yet", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Add an admin" }),
        ).toHaveCount(0);
        for (const title of [
          "Who else can see the System page",
          "Who else can change feature switches",
          "Others who can change permissions",
        ])
          await expect(
            page.getByRole("heading", { level: 2, name: title }),
          ).toHaveCount(0);
        // Sending an invitation to the first admin isn't built here: nothing in
        // the empty state may look as if it does.
        await expect(main.getByRole("button", { name: /invit/i })).toHaveCount(
          0,
        );
        await expect(main.getByRole("link", { name: /invit/i })).toHaveCount(0);
        await shot(page, testInfo, "admins-empty");
      }),
    ),
  );
});

test("Confirm Admins with members but no admin yet says No admins yet and keeps Add an admin, the way to make the first admin", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(60_000);
  await makeMember({
    lastName: `Pickable${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await page.goto("/system/admins");
      const main = page.getByRole("main");
      await expect(
        main.getByText("No admins yet", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Add an admin" }),
      ).toBeVisible();
      await expect(main.getByRole("button", { name: /invit/i })).toHaveCount(0);
      await expect(main.getByRole("link", { name: /invit/i })).toHaveCount(0);
    }),
  );
});
