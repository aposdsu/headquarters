// The QR code switched off in the check-in settings, which are one set for the
// whole chapter, so this runs apart and puts the setting back.
import type { Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { CHECK_IN_SETTING_ROWS } from "../../server/check-in.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officer } from "./closing-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { expectGonePage, expectOnlyTitle } from "./title-helpers";

needsDatabase();

test("Confirm the scan page with QR check-in switched off has one tab title, No longer available", async ({
  context,
  page,
}) => {
  const member = await makeMember({ lastName: `QrOff${tag()}`, signIn: true });
  await signIn(context, member.email);
  const db = getDb();
  const name = CHECK_IN_SETTING_ROWS.qr;
  const [saved] = await db
    .select()
    .from(chapterSettings)
    .where(eq(chapterSettings.name, name));
  const save = (value: string) =>
    db
      .insert(chapterSettings)
      .values({ name, value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
  try {
    // With it on the page is found, so what follows is the setting's doing.
    await save("true");
    await page.goto("/check-in/not-a-real-code");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectOnlyTitle(page, "Check in");

    await save("false");
    await page.goto("/check-in/not-a-real-code");
    await expectGonePage(page);
  } finally {
    if (saved) await save(saved.value);
    else await db.delete(chapterSettings).where(eq(chapterSettings.name, name));
  }
});

test("Confirm two officers who each change a different check-in setting from pages opened together both keep theirs", async ({
  browser,
}, testInfo) => {
  const db = getDb();
  const names = Object.values(CHECK_IN_SETTING_ROWS);
  const before = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, names));
  const reset = () =>
    db.delete(chapterSettings).where(inArray(chapterSettings.name, names));
  const value = async (name: string) =>
    (
      await db
        .select()
        .from(chapterSettings)
        .where(eq(chapterSettings.name, name))
    )[0]?.value;
  const contexts = [await browser.newContext(), await browser.newContext()];
  try {
    await reset();
    const pages: Page[] = [];
    for (const context of contexts) {
      const who = await officer(`Set${tag()}`, "change-chapter-settings");
      await signIn(context, who.email);
      const page = await context.newPage();
      await page.goto("/settings/chapter/check-in");
      await expect(
        page.getByRole("checkbox", { name: "Send a photo" }),
      ).toBeChecked();
      pages.push(page);
    }
    const [first, second] = pages;
    const save = async (page: Page) => {
      await click(
        page
          .getByRole("button", { name: "Save changes" })
          .filter({ visible: true }),
      );
      await expect(page.getByText("Saved.").first()).toBeVisible();
    };

    await click(first!.getByRole("checkbox", { name: "Send a photo" }));
    await save(first!);
    await click(
      second!.getByRole("checkbox", {
        name: /Let people check in without signing up/,
      }),
    );
    await save(second!);

    expect(await value(CHECK_IN_SETTING_ROWS.photo)).toBe("false");
    expect(await value(CHECK_IN_SETTING_ROWS.withoutSignUp)).toBe("true");
    await second!.reload();
    await expect(
      second!.getByRole("checkbox", { name: "Send a photo" }),
    ).not.toBeChecked();
    await shot(second!, testInfo, "both-check-in-settings-kept");
  } finally {
    for (const context of contexts) await context.close();
    await reset();
    if (before.length) await db.insert(chapterSettings).values(before);
  }
});
