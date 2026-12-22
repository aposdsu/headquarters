import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { updateCalendar } from "../../server/actions/calendars.ts";
import { getDb } from "../../server/db/index.ts";
import { calendarAudiences, calendars } from "../../server/db/schema.ts";
import { officer, tag } from "./closing-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// Calendars in chapter settings, screens. Who sees what, Google and the
// refusals are in calendar-settings.test.ts. The one calendar made here has a
// name no other run uses and is deleted again in the same test.

needsDatabase();

const CALENDARS = "/settings/chapter/calendars";
const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

test("Confirm someone with Manage calendars makes a calendar, sees it listed for everyone, is refused a name that's taken, and can delete it again", async ({
  context,
  page,
}, testInfo) => {
  const name = `Socials ${Date.now()}`;
  await signIn(context, SEEDED.admin);
  await page.goto(CALENDARS);
  const m = main(page);
  await expect(
    m.getByRole("heading", { name: "Requirement calendars" }),
  ).toBeVisible();
  await expect(
    m.getByRole("heading", { name: "Chapter calendars" }),
  ).toBeVisible();

  await click(m.getByRole("link", { name: /New calendar/ }).first());
  await expect(page).toHaveURL(/\/settings\/chapter\/calendars\/new$/);
  await page.getByLabel("Name").fill(name);
  await expect(
    main(page).getByText(
      "People with Manage calendars always see every calendar.",
      { exact: true },
    ),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Create calendar" }));
  await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
  await expect(
    page
      .getByText("Calendar created. Organisers can put events on it now.")
      .first(),
  ).toBeVisible();
  const row = main(page).getByRole("link", { name: new RegExp(name) });
  await expect(row).toContainText("Everyone in the chapter");
  await expect(row).toContainText("No upcoming events");
  await shot(page, testInfo, "calendars-list");

  await page.goto(`${CALENDARS}/new`);
  await page.getByLabel("Name").fill(name.toUpperCase());
  await click(page.getByRole("button", { name: "Create calendar" }));
  await expect(
    page.getByText(`There's already a calendar called ${name.toUpperCase()}.`),
  ).toBeVisible();

  await page.goto(CALENDARS);
  await click(main(page).getByRole("link", { name: new RegExp(name) }));
  await click(page.getByRole("button", { name: "Delete calendar…" }));
  await expect(
    dialog(page).getByText(`Delete ${name}?`, { exact: true }),
  ).toBeVisible();
  await expect(
    dialog(page).getByText("It has no events.", { exact: true }),
  ).toBeVisible();
  await click(dialog(page).getByRole("button", { name: "Delete calendar" }));
  await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
  await expect(
    main(page).getByRole("link", { name: new RegExp(name) }),
  ).toHaveCount(0);
});

test("Confirm a member without Manage calendars gets the no-permission state at every Calendars address", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  for (const path of [CALENDARS, `${CALENDARS}/new`]) {
    await page.goto(path);
    await expect(
      page.getByText(/don.t have permission|no permission/i).first(),
    ).toBeVisible();
    await expect(page.getByLabel("Name")).toHaveCount(0);
  }
});

test("Confirm changing a calendar's name from a page loaded before someone limited who sees it keeps their limit", async ({
  context,
  page,
}, testInfo) => {
  const db = getDb();
  const t = tag();
  const other = await officer(`Cal${t}`, "manage-calendars");
  const [calendar] = await db
    .insert(calendars)
    .values({ name: `Limited ${t}`, color: "blue" })
    .returning();
  const id = calendar!.id;
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/${id}`);
    await expect(page.getByLabel("Name")).toHaveValue(`Limited ${t}`);

    const limited = await updateCalendar(
      db,
      { memberId: other.id },
      {
        calendarId: id,
        name: `Limited ${t}`,
        color: "blue",
        audience: { kind: "executive-board" },
      },
    );
    expect(limited.ok, JSON.stringify(limited)).toBe(true);

    await page.getByLabel("Name").fill(`Renamed ${t}`);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect
      .poll(
        async () =>
          (await db.select().from(calendars).where(eq(calendars.id, id)))[0]
            ?.name,
      )
      .toBe(`Renamed ${t}`);
    const audience = await db
      .select()
      .from(calendarAudiences)
      .where(eq(calendarAudiences.calendarId, id));
    expect(audience).toHaveLength(1);
    expect(audience[0]!.groupId).not.toBeNull();
    await shot(page, testInfo, "renamed-calendar-still-limited");
  } finally {
    await db.delete(calendars).where(eq(calendars.id, id));
  }
});
