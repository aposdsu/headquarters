import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { changingFieldsTest } from "./onboarding-helpers";
import { back } from "./discard-helpers";
import { LIST, fieldRow } from "./profile-fields-helpers";
import { choose, main, tag } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";

// A field asked during onboarding adds a step for every new member, so this
// runs apart from all other specs. The rest of the Profile fields screens are in
// profile-fields.spec.ts, which also says what they assume of the form.

needsDatabase();

changingFieldsTest(
  "Confirm an admin adds a field with who sees it, who decides, who edits it and asking for it in onboarding, sees it in the list marked Required, then deletes it with a confirmation",
  async ({ context, page }, testInfo) => {
    const name = `Major ${testInfo.project.name} ${tag()}`;
    await signIn(context, SEEDED.admin);
    await page.goto(LIST);
    await click(control(main(page), "Add field").first());

    await page.getByLabel("Name", { exact: true }).fill("");
    await click(page.getByRole("button", { name: /^Add field$/ }));
    await expect(page.getByText("Give the field a name.")).toBeVisible();

    await page.getByLabel("Name", { exact: true }).fill(name);
    await choose(page, "Who can see it", "Private");
    await click(page.getByRole("radio", { name: "Each member" }));
    await click(page.getByRole("radio", { name: "Only officers" }));
    await click(
      page.getByRole("checkbox", { name: "Ask for it during onboarding" }),
    );
    await shot(page, testInfo, "profile-field-form");
    await click(page.getByRole("button", { name: /^Add field$/ }));

    await expect(page).toHaveURL(new RegExp(`${LIST}$`));
    const row = control(main(page), new RegExp(name)).first();
    await expect(row).toBeVisible();
    await expect(
      main(page).getByText(
        /Short text · Private · Each member chooses · Only officers edit it/,
      ),
    ).toBeVisible();
    await expect(fieldRow(page, name).getByText("Required")).toBeVisible();

    // Back finds the form empty, and saving it makes a second field.
    if (!isPhone(page)) {
      const second = `Minor ${tag()}`;
      await back(page);
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
      await page.getByLabel("Name", { exact: true }).fill(second);
      await click(page.getByRole("button", { name: /^Add field$/ }));
      await expect(page).toHaveURL(new RegExp(`${LIST}$`));
      const saved = await getDb().$client.query(
        "select name from profile_fields where name in ($1, $2)",
        [name, second],
      );
      expect(saved.rows).toHaveLength(2);
      await getDb().$client.query(
        "delete from profile_fields where name = $1",
        [second],
      );
    }

    await click(row);
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
    await click(page.getByRole("button", { name: "Delete field…" }));
    const dialog = page.getByRole("dialog", {
      name: `Delete the ${name} field?`,
    });
    await expect(dialog).toBeVisible();
    await click(dialog.getByRole("button", { name: "Delete field" }));
    await expect(page.getByText("Field deleted.")).toBeVisible();
    // Pages left a moment ago stay in the document, hidden.
    await expect(page.getByText(name).filter({ visible: true })).toHaveCount(0);
  },
);
