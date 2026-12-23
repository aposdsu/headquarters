// What deleting an account type says it takes away, where that depends on the
// feature switches' stored rows. The whole chapter shares those, so this file
// runs apart from all other specs, and its `test` puts every row back.
import { inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  featureSwitchAudience,
  grants,
  roles,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { setSwitch, test } from "./feature-switches-page-helpers";
import { THIS_TERM, makeAccountType, tag } from "./roster-helpers";
import { SEEDED, click, shot } from "./shell-helpers";

const LIST = "/settings/chapter/account-types";

test("Confirm deleting a type that was given roles and a feature switch set to some people lists them in the question, and one given neither asks without the list", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const given = await makeAccountType(`Given ${t}`);
  const bare = await makeAccountType(`Bare ${t}`);
  const db = getDb();
  const made = await db
    .insert(roles)
    .values([{ name: `Host ${t}` }, { name: `Money ${t}` }])
    .returning({ id: roles.id });
  await db.insert(grants).values(
    made.map((role) => ({
      roleId: role.id,
      termId: THIS_TERM,
      accountTypeId: given.id,
    })),
  );
  // Both switches were given the type; only the one set to some people goes by
  // who was chosen.
  await setSwitch("blog", "some");
  await setSwitch("roster", "everyone");
  await db.insert(featureSwitchAudience).values(
    ["blog", "roster"].map((switchName) => ({
      switchName,
      accountTypeId: given.id,
    })),
  );
  const past =
    "Members who had it in past terms keep it in those terms' records.";
  const ask = async (name: string) => {
    await click(
      page.getByRole("button", { name: `More for ${name}`, exact: true }),
    );
    await click(page.getByRole("menuitem", { name: "Delete…" }));
    const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
    await expect(dialog).toBeVisible();
    return dialog;
  };

  try {
    await page.goto(LIST);
    const full = await ask(given.name);
    await expect(
      full.getByText(
        `${past} Roles and feature switches given to it are taken away.`,
      ),
    ).toBeVisible();
    await expect(full.getByRole("listitem")).toHaveText([
      `2 roles: Host ${t}, Money ${t}`,
      "1 feature switch: Blog",
    ]);
    await shot(page, testInfo, "account-types-delete-given");
    await click(full.getByRole("button", { name: "Cancel" }));
    await expect(full).toBeHidden();

    const plain = await ask(bare.name);
    await expect(plain.getByText(past, { exact: true })).toBeVisible();
    await expect(plain.getByRole("listitem")).toHaveCount(0);
  } finally {
    await db.delete(roles).where(
      inArray(
        roles.id,
        made.map((role) => role.id),
      ),
    );
    await db
      .delete(accountTypes)
      .where(inArray(accountTypes.id, [given.id, bare.id]));
  }
});
