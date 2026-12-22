// The QR code switched off in the check-in settings, which are one set for the
// whole chapter, so this runs apart and puts the setting back.
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { CHECK_IN_SETTING_ROWS } from "../../server/check-in.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { needsDatabase } from "./shell-helpers";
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
