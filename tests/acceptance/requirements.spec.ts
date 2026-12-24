import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../../server/db/schema.ts";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import { textContrast } from "./contrast-helpers";
import { makeAccountType, makeMember, THIS_TERM } from "./roster-helpers";

// Requirements, screens: /requirements (the list), /requirements/new
// and /requirements/{id}/edit (the form). The server rules, the duration parsing, the
// color order and the switch are in requirements.test.ts (Vitest). With the
// switch off: requirements.switches-off.spec.ts.
//
// SHARED STATE: specs run in parallel against one seeded database, so every
// test names its requirement with a unique tag and looks only for its own, and
// the "first unused color" rule is checked in Vitest, not here. The e2e
// database's current term is the seeded "Fall 2026" (past: "Spring 2026").
//
// Gap: credit doesn't exist yet, so the delete confirmation is proven for a
// requirement nobody has credit for ("Nobody has credit for it yet.").
//
// What the tests expect on the form (assumed, no approved wording): the part
// fields are labelled "Part 1", "Part 2", ... and "How it's counted" is a
// select (native, or a button/combobox listing options by name).

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");
const tag = () => randomUUID().slice(0, 6);

/** Works for a native <select> and for a custom one that opens a list. */
async function choose(page: Page, label: string, option: string) {
  const field = page.getByLabel(label, { exact: true });
  const isNative = await field.evaluate((el) => el.tagName === "SELECT");
  if (isNative) {
    await field.selectOption({ label: option });
  } else {
    await click(field);
    await page
      .getByRole("option", {
        name: typeof option === "string" ? new RegExp(`^${option}`) : option,
      })
      .click();
  }
}

async function fillCommon(page: Page, name: string, kind: string) {
  await page.getByLabel("Name", { exact: true }).fill(name);
  await choose(page, "How it's counted", kind);
}

async function openNew(page: Page) {
  await page.goto("/requirements");
  await click(control(page, "New requirement").first());
  await expect(page).toHaveURL(/\/requirements\/new$/);
  await expect(
    page.getByRole("heading", { name: "New requirement", level: 1 }),
  ).toBeVisible();
}

const create = (page: Page) =>
  click(page.getByRole("button", { name: "Create requirement" }));

/** Creates a plain hours requirement and returns to the list. */
async function makeOne(page: Page, name: string, extra?: () => Promise<void>) {
  await openNew(page);
  await fillCommon(page, name, "Hours and minutes");
  await extra?.();
  await create(page);
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
}

const rowFor = (page: Page, name: string): Locator =>
  MAIN(page).getByText(name, { exact: true }).filter({ visible: true }).first();

async function expectRefused(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
}

test("Confirm a member with 'set requirements' creates a requirement with named parts, a kind and a cap, and it is saved for the current term", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const name = `Service ${tag()}`;
  await openNew(page);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await choose(page, "How it's counted", "Hours and minutes");
  await expect(page.getByText("Like 15 service hours.").first()).toBeVisible();
  await click(page.getByRole("button", { name: "Add a part" }));
  await page.getByLabel("Part 1", { exact: true }).fill("Campus");
  await click(page.getByRole("button", { name: "Add a part" }));
  await page.getByLabel("Part 2", { exact: true }).fill("Community");
  await expect(
    page.getByRole("button", { name: "Remove part Campus" }),
  ).toBeVisible();
  await page.getByLabel("Cap on outside credit").fill("5h");
  await shot(page, testInfo, "requirement-form-filled");
  await create(page);
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);

  // In the list, for the current term, with its kind and cap.
  await page.goto("/requirements");
  await expect(page.getByLabel("Term")).toBeVisible();
  await expect(rowFor(page, name)).toBeVisible();
  const row = MAIN(page)
    .locator("tr, a")
    .filter({ hasText: name })
    .filter({ visible: true })
    .first();
  await expect(row).toContainText("Hours");
  await expect(row).toContainText("Up to 5h");
  await shot(page, testInfo, "requirements-list");

  // Opening it again shows what was saved, hours in HQ's way of writing them.
  await click(row);
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
  await page.goto(page.url().replace(/\/?$/, "") + "/edit");
  await expect(
    page.getByRole("heading", { name: `Edit ${name}`, level: 1 }),
  ).toBeVisible();
  await expect(page.getByLabel("Cap on outside credit")).toHaveValue("5h");
  await expect(page.getByLabel("Part 1", { exact: true })).toHaveValue(
    "Campus",
  );
  await expect(page.getByLabel("Part 2", { exact: true })).toHaveValue(
    "Community",
  );
});

test("Confirm each 'How it's counted' option shows its description under the select", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  const options: [string, string][] = [
    ["Hours and minutes", "Like 15 service hours."],
    ["A count", "Like 6 interviews."],
    [
      "A percentage of events",
      "Like attending 75% of chapter meetings. Only events that give this requirement's credit count.",
    ],
    ["Counter only", "Nothing is required. Nobody is behind on it."],
  ];
  for (const [option, description] of options) {
    await choose(page, "How it's counted", option);
    await expect(
      page.getByText(description, { exact: true }).filter({ visible: true }),
    ).toHaveCount(1);
  }
  await shot(page, testInfo, "requirement-how-its-counted");
});

test("Confirm a requirement with no target is shown as a plain counter", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const name = `Rush ${tag()}`;
  await openNew(page);
  await fillCommon(page, name, "Counter only");
  await create(page);
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/requirements");
  const row = MAIN(page)
    .locator("tr, a")
    .filter({ hasText: name })
    .filter({ visible: true })
    .first();
  await expect(row).toContainText("Counter only");
});

test("Confirm a count cap that isn't a whole number is refused with 'Enter a whole number, like 6.' and nothing is saved", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const name = `Interviews ${tag()}`;
  await openNew(page);
  await fillCommon(page, name, "A count");
  await page.getByLabel("Cap on outside credit").fill("2.5");
  await create(page);
  await expect(page.getByText("Enter a whole number, like 6.")).toBeVisible();
  await expect(page).toHaveURL(/\/requirements\/new$/);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  await page.goto("/requirements");
  await expect(MAIN(page).getByText(name, { exact: true })).toHaveCount(0);
});

test("Confirm hours typed as 1:30, 1h 30m, 1.5h, 90m or 1.5 each read as 1 hour 30 minutes in words under the field", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await choose(page, "How it's counted", "Hours and minutes");
  const cap = page.getByLabel("Cap on outside credit");
  for (const text of ["1:30", "1h 30m", "1.5h", "90m", "1.5"]) {
    await cap.fill(text);
    await expect(
      page.getByText("1 hour 30 minutes", { exact: true }),
      text,
    ).toBeVisible();
  }
  await cap.fill("15");
  await expect(page.getByText("15 hours", { exact: true })).toBeVisible();
  await cap.fill("45m");
  await expect(page.getByText("45 minutes", { exact: true })).toBeVisible();
  await shot(page, testInfo, "duration-field-reading");
});

test("Confirm an hours cap is saved and shown as 1h 30m, and 1:75 shows 'Enter a length of time, like 1:30 or 1h 30m.' and is refused", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const name = `Hours ${tag()}`;
  await openNew(page);
  await fillCommon(page, name, "Hours and minutes");
  const cap = page.getByLabel("Cap on outside credit");

  await cap.fill("1:75");
  await create(page);
  await expect(
    page.getByText("Enter a length of time, like 1:30 or 1h 30m."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/requirements\/new$/);
  await shot(page, testInfo, "duration-field-error");

  await cap.fill("90m");
  await create(page);
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/requirements");
  const row = MAIN(page)
    .locator("tr, a")
    .filter({ hasText: name })
    .filter({ visible: true })
    .first();
  await expect(row).toContainText("Up to 1h 30m");
});

test("Confirm the Color field offers eight colors, shows a live preview, and the chosen color is saved", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const name = `Color ${tag()}`;
  await openNew(page);
  await expect(
    page.getByText("Its calendar and credit labels use this color."),
  ).toBeVisible();
  const group = page.getByRole("radiogroup", { name: "Color" });
  await expect(group.getByRole("radio")).toHaveCount(8);
  for (const c of [
    "Blue",
    "Green",
    "Purple",
    "Orange",
    "Pink",
    "Yellow",
    "Red",
    "Gray",
  ]) {
    await expect(group.getByRole("radio", { name: c })).toHaveCount(1);
  }
  // A new requirement starts on a color already chosen.
  await expect(group.getByRole("radio", { checked: true })).toHaveCount(1);

  await page.getByLabel("Name", { exact: true }).fill(name);
  await expect(page.getByText("Preview", { exact: true })).toBeVisible();
  await expect(
    page.getByText(name).filter({ visible: true }).first(),
  ).toBeVisible();
  await click(group.getByRole("radio", { name: "Pink" }));
  await expect(group.getByRole("radio", { name: "Pink" })).toBeChecked();
  await choose(page, "How it's counted", "Hours and minutes");
  await shot(page, testInfo, "requirement-color-field");
  await create(page);
  await expect(page.getByText("Saved.")).toBeVisible();

  // Reopen it: the same color is picked.
  await page.goto("/requirements");
  await click(rowFor(page, name));
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
  await page.goto(page.url().replace(/\/?$/, "") + "/edit");
  await expect(
    page
      .getByRole("radiogroup", { name: "Color" })
      .getByRole("radio", { name: "Pink" }),
  ).toBeChecked();
});

test("Confirm the list shows each requirement as a filled label in its own color", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const colored: Record<string, string> = {};
  for (const color of ["Pink", "Blue"]) {
    const name = `Label ${color} ${tag()}`;
    await openNew(page);
    await fillCommon(page, name, "Hours and minutes");
    await click(
      page
        .getByRole("radiogroup", { name: "Color" })
        .getByRole("radio", { name: color }),
    );
    await create(page);
    await expect(page.getByText("Saved.")).toBeVisible();
    colored[color] = name;
  }
  await page.goto("/requirements");
  const fill = async (name: string) =>
    rowFor(page, name).evaluate((el) => {
      // The label itself, or the nearest ancestor with a fill.
      for (let n: Element | null = el; n; n = n.parentElement) {
        const bg = getComputedStyle(n).backgroundColor;
        if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
        if (n.tagName === "TR" || n.tagName === "MAIN") break;
      }
      return "none";
    });
  const pink = await fill(colored.Pink!);
  const blue = await fill(colored.Blue!);
  expect(pink, "Pink label is filled").not.toBe("none");
  expect(blue, "Blue label is filled").not.toBe("none");
  expect(pink).not.toBe(blue);
});

test("Confirm deleting a requirement first says what will change, its calendar's removal last, and deleting returns to the list with 'Deleted.'", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const name = `Doomed ${tag()}`;
  await makeOne(page, name);
  await page.goto(page.url().replace(/\/?$/, "") + "/edit");
  await expect(
    page.getByText(
      "Its credit and required amounts are deleted for every term.",
    ),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Delete requirement…" }));
  const dialog = page
    .getByRole("dialog", { name: `Delete ${name}?` })
    .or(page.getByRole("alertdialog", { name: `Delete ${name}?` }));
  await expect(dialog).toBeVisible();
  // With Google calendars switched off the calendar was never made in Google.
  const calendarGoes = `The ${name} calendar is removed${switchOn("google-calendars") ? " from Google Calendar" : ""}`;
  await expect(dialog.getByRole("listitem")).toHaveText([
    "Nobody has credit for it yet.",
    calendarGoes,
  ]);
  await shot(page, testInfo, "requirement-delete-confirmation");

  // Cancel keeps it.
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
  await page.goto("/requirements");
  await expect(rowFor(page, name)).toBeVisible();

  // Delete it, now that somebody has credit for it.
  await click(rowFor(page, name));
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
  const member = await makeMember({ lastName: `Credited${tag()}` });
  await getDb()
    .insert(credits)
    .values({
      requirementId: page.url().split("/").pop()!,
      termId: THIS_TERM,
      memberId: member.id,
      amount: 60,
    });
  await page.goto(page.url().replace(/\/?$/, "") + "/edit");
  await click(page.getByRole("button", { name: "Delete requirement…" }));
  await expect(dialog.getByRole("listitem")).toHaveText([
    "1 credit for 1 member is deleted",
    calendarGoes,
  ]);
  await click(
    dialog.getByRole("button", { name: "Delete requirement", exact: true }),
  );
  await expect(page.getByText(`Deleted ${name}.`)).toBeVisible();
  await expect(page).toHaveURL(/\/requirements$/);
  await expect(MAIN(page).getByText(name, { exact: true })).toHaveCount(0);
});

test("Confirm past terms show their requirements read only, and a new requirement belongs to the current term", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const name = `Term ${tag()}`;
  await makeOne(page, name);
  await page.goto("/requirements");
  const term = page.getByLabel("Term");
  await expect(term).toBeVisible();
  await expect(term).toContainText("Fall 2026 (current)");
  await expect(rowFor(page, name)).toBeVisible();

  await choose(page, "Term", "Spring 2026");
  await expect(page.getByText("Past terms can't be changed.")).toBeVisible();
  await expect(control(page, "New requirement")).toHaveCount(0);
  await expect(MAIN(page).getByText(name, { exact: true })).toHaveCount(0);
});

test("Confirm a member without 'set requirements' is refused the new and edit requirement pages and sees no Manage requirements entry", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await expectRefused(page, "/requirements/new");
  await expectRefused(
    page,
    "/requirements/5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10/edit",
  );
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Manage requirements" }),
  ).toHaveCount(0);
});

// Falling-behind notices already sent open the officers' address, so it has to
// take a member on to their own page.
test("Confirm a member with no officer permission who opens the officers' requirements address lands on their own Requirements page, and an officer stays on Manage requirements", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/requirements");
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(
    page.getByRole("heading", { name: "Requirements", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText("You don't have permission to see this."),
  ).toHaveCount(0);
  await shot(page, testInfo, "member-sent-to-own-requirements");

  await context.clearCookies();
  await signIn(context, SEEDED.exec);
  await page.goto("/requirements");
  await expect(
    page.getByRole("heading", { name: "Manage requirements", level: 1 }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/requirements$/);
});

test("Confirm a member with other permissions (a Service Chair) but not 'set requirements' can't open the new requirement form", async ({
  context,
  page,
}) => {
  await signIn(context, "sam.okafor@example.test"); // Service Chair: Chair role (create tasks), not set requirements
  await expectRefused(page, "/requirements/new");
});

test("Confirm the delete requirement button's text is readable in dark mode, resting and hovered", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await makeOne(page, `Readable ${tag()}`);
  await page.goto(page.url().replace(/\/?$/, "") + "/edit");
  const remove = page.getByRole("button", { name: "Delete requirement…" });
  await expect(remove).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  expect
    .soft(await textContrast(remove), "resting")
    .toBeGreaterThanOrEqual(4.5);
  await remove.hover();
  expect(await textContrast(remove), "hovered").toBeGreaterThanOrEqual(4.5);
  await shot(page, testInfo, "dark-delete-requirement");
});

test("Confirm blocking credit added by hand keeps the cap, so progress stays the same and unticking later shows the cap again", async ({
  context,
  page,
}, testInfo) => {
  // A 5h cap, and 8h already added by hand to one member.
  const db = getDb();
  const t = tag();
  const type = await makeAccountType(`Capped type ${t}`);
  const member = await makeMember({ lastName: `Capped${t}`, typeId: type.id });
  const [r] = await db
    .insert(requirements)
    .values({
      name: `Capped ${t}`,
      color: "blue",
      kind: "hours",
      outsideCap: 300,
    })
    .returning({ id: requirements.id });
  const id = r!.id;
  await db
    .insert(requirementTerms)
    .values({ requirementId: id, termId: THIS_TERM });
  await db.insert(requirementTargets).values({
    requirementId: id,
    termId: THIS_TERM,
    accountTypeId: type.id,
    amount: 6000,
  });
  await db.insert(credits).values({
    requirementId: id,
    termId: THIS_TERM,
    memberId: member.id,
    amount: 480,
  });

  await signIn(context, SEEDED.exec);
  const row = MAIN(page).getByRole("row").filter({ hasText: member.lastName });
  const expectFiveHours = async () => {
    await page.goto(`/requirements/${id}`);
    await expect(row).toContainText("5h");
    await expect(row).not.toContainText("8h");
  };
  const box = page.getByRole("checkbox", {
    name: /Block credit added by hand/,
  });
  const save = async () => {
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.")).toBeVisible();
  };
  await expectFiveHours();

  await page.goto(`/requirements/${id}/edit`);
  await box.check();
  await save();
  await expectFiveHours();

  await page.goto(`/requirements/${id}/edit`);
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(page.getByLabel("Cap on outside credit")).toHaveValue("5h");
  await shot(page, testInfo, "cap-kept-after-blocking");
});
