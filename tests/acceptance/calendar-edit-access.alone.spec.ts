import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// Chapter settings › Events, screen. It changes a chapter-wide setting that
// event editing reads, so it runs alone and puts the setting back.

needsDatabase();

test("Confirm someone who can change chapter settings turns on Chairs can edit their events at Events and sees Saved.", async ({
  context,
  page,
}, testInfo) => {
  const { $client } = getDb();
  const kept = (
    await $client.query(
      "select value from chapter_settings where name = 'chairsCanEditEvents'",
    )
  ).rows[0]?.value as string | undefined;
  try {
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/events");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "Events", exact: true }).first(),
    ).toBeVisible();
    const box = main.getByRole("checkbox", {
      name: "Chairs can edit their events",
    });
    await expect(box).not.toBeChecked();
    await box.check();
    await click(main.getByRole("button", { name: "Save changes" }));
    await expect(
      page.getByText("Saved.", { exact: true }).first(),
    ).toBeVisible();
    await shot(page, testInfo, "chairs-can-edit-their-events");

    await page.reload();
    await expect(
      page
        .getByRole("main")
        .getByRole("checkbox", { name: "Chairs can edit their events" }),
    ).toBeChecked();
  } finally {
    await $client.query(
      "delete from chapter_settings where name = 'chairsCanEditEvents'",
    );
    if (kept !== undefined)
      await $client.query(
        "insert into chapter_settings (name, value) values ('chairsCanEditEvents', $1)",
        [kept],
      );
  }
});
