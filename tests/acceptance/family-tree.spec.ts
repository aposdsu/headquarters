import type { Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { familyLinks, lineFamilies, members } from "../../server/db/schema.ts";
import { checkAccessibility, expect, test } from "../support/test";
import {
  FAMILIES,
  TREE,
  bigOf,
  card,
  dashedLines,
  expectBelow,
  lineIn,
  lineName,
  pick,
  showList,
  signInAs,
  world,
  type Person,
} from "./family-tree-helpers";
import { back } from "./discard-helpers";
import {
  answers,
  closeAgain,
  openWithoutScripts,
} from "./first-drawing-helpers";
import { grantOnly } from "./invitations-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";

// The family tree's screens: editing bigs and littles, the diagram, lines and
// families, the profile row and Manage families. What the server refuses is in
// family-tree.test.ts (Vitest), and the switched-off server is in
// family-tree.switches-off.spec.ts.

needsDatabase();

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

/** The family and line row on a member's profile. */
async function profileRow(
  page: Page,
  member: Person,
  family: string,
  root: Person,
) {
  await page.goto(`/members/${member.id}`);
  const row = page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(`${family} · ${lineName(root)}`) });
  await expect(row).toBeVisible();
  return row;
}

/** Opens Edit bigs from the member's card in the tree. */
async function editBigs(page: Page, member: Person) {
  await page.goto(`${TREE}?member=${member.id}`);
  await click(card(page, member));
  await click(page.getByRole("button", { name: /^Edit bigs/ }));
  const form = dialog(page).filter({
    hasText: new RegExp(`${member.name}['’]s bigs`),
  });
  await expect(form).toBeVisible();
  return form;
}

test("Confirm on a phone Add a big opens its sheet with focus in the search, by tap or by typing, Enter picks the highlighted person, and Escape or Cancel closes only that sheet, back to the Add a big field", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones open a second sheet.");
  const w = await world();
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await signInAs(page, w, "edit-the-family-tree");

  const form = await editBigs(page, little);
  const field = form.getByRole("combobox", { name: "Add a big" });
  const sheet = page.getByRole("dialog", { name: "Add a big" });
  const search = sheet.getByRole("combobox", { name: "Add a big" });
  const option = sheet.getByRole("option", { name: new RegExp(big.last) });

  // A keyboard alone: typing in the field carries on in the sheet.
  await field.focus();
  await expect(field).toBeFocused();
  await page.keyboard.type(big.last);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue(big.last);
  await expect(option).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(form).toBeVisible();
  await expect(field).toBeFocused();

  // After a tap, focus may come back to the box around the field instead, which
  // leaves the phone's keyboard down; never to the dialog or its x.
  const backAtTheField = () =>
    expect
      .poll(
        () =>
          field.evaluate((el) => {
            const at = document.activeElement;
            return (
              !!at &&
              at.contains(el) &&
              (at === el || !at.querySelector("button"))
            );
          }),
        { message: "focus is at the Add a big field" },
      )
      .toBe(true);
  for (const leave of ["Escape", "Cancel"]) {
    await click(field);
    await expect(search).toBeFocused();
    if (leave === "Escape") await page.keyboard.press("Escape");
    else await click(sheet.getByRole("button", { name: "Cancel" }));
    await expect(sheet).toBeHidden();
    await expect(form).toBeVisible();
    await backAtTheField();
  }

  // A tap: the sheet is ready to type into.
  await click(field);
  await expect(search).toBeFocused();
  await page.keyboard.type(big.last);
  await expect(option).toBeVisible();
  await shot(page, testInfo, "add-a-big-sheet");
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(
    form.getByRole("button", { name: `Remove ${big.name}` }),
  ).toBeVisible();
});

test("Confirm Edit bigs closes only its results on the first Escape, and asks Discard changes? before Escape, the x or the backdrop closes it over an unsaved change, Keep editing returning to the choices and the control last used, and Discard saving nothing", async ({
  page,
}, testInfo) => {
  const w = await world();
  const redwood = await w.family("Redwood");
  const oak = await w.family("Oak");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  const root = await w.person("Ben");
  const other = await w.person("Chloe");
  await lineIn(big, redwood);
  await lineIn(root, redwood);
  await bigOf(big, little);
  await signInAs(page, w, "edit-the-family-tree", "manage-families");

  const question = page
    .getByRole("dialog", { name: "Discard changes?" })
    .or(page.getByRole("alertdialog", { name: "Discard changes?" }));
  const answer = async (name: "Keep editing" | "Discard") => {
    await expect(question).toContainText(/Your changes won['’]t be saved\./);
    await click(question.getByRole("button", { name }));
    await expect(question).toBeHidden();
  };

  // Nothing changed: Escape closes the results first, then the dialog.
  let form = await editBigs(page, little);
  if (!isPhone(page)) {
    const field = form.getByRole("combobox", { name: "Add a big" });
    const option = page.getByRole("option", { name: new RegExp(other.last) });
    await field.fill(other.last);
    await expect(option).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(option).toHaveCount(0);
    await expect(form).toBeVisible();
    await expect(field).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(question).toHaveCount(0);

  // Official changed to Unofficial, then Escape.
  form = await editBigs(page, little);
  const unofficial = form.getByRole("radio", { name: "Unofficial" });
  await click(unofficial);
  await page.keyboard.press("Escape");
  await answer("Keep editing");
  await expect(unofficial).toBeChecked();
  await expect(unofficial).toBeFocused();
  // The x takes focus when pressed, and going back still returns to the radio.
  await click(form.getByRole("button", { name: "Close", exact: true }));
  await answer("Keep editing");
  await expect(unofficial).toBeFocused();
  // The dialog's own Cancel asks nothing.
  await click(form.getByRole("button", { name: "Cancel" }));
  await expect(form).toBeHidden();
  await expect(question).toHaveCount(0);

  // Someone removed, then the x and the backdrop.
  form = await editBigs(page, little);
  const remove = form.getByRole("button", { name: `Remove ${big.name}` });
  await click(remove);
  await click(form.getByRole("button", { name: "Close", exact: true }));
  await expect(question).toBeVisible();
  await shot(page, testInfo, "discard-changes");
  await answer("Keep editing");
  await expect(form).toBeVisible();
  await expect(remove).toHaveCount(0);
  await page.mouse.click(5, 5);
  await answer("Discard");
  await expect(form).toBeHidden();

  // Another family chosen.
  form = await editBigs(page, root);
  const family = form.getByLabel("Family", { exact: true });
  await family.selectOption(oak.id);
  await page.keyboard.press("Escape");
  await answer("Keep editing");
  await expect(family).toHaveValue(oak.id);
  await click(form.getByRole("button", { name: "Close", exact: true }));
  await answer("Discard");
  await expect(form).toBeHidden();

  // Someone added.
  form = await editBigs(page, root);
  await pick(page, /Add a big|Search members/, other);
  await click(form.getByRole("button", { name: "Close", exact: true }));
  await answer("Discard");
  await expect(form).toBeHidden();

  // Nothing was saved.
  const links = await getDb()
    .select()
    .from(familyLinks)
    .where(inArray(familyLinks.littleId, [little.id, root.id]));
  expect(links).toMatchObject([
    { bigId: big.id, littleId: little.id, official: true },
  ]);
  const lines = await getDb()
    .select()
    .from(lineFamilies)
    .where(eq(lineFamilies.rootId, root.id));
  expect(lines).toMatchObject([{ familyId: redwood.id }]);
});

for (const end of ["bigs", "littles"] as const) {
  const title =
    end === "bigs"
      ? "Confirm a member with Edit the family tree who adds a big with Edit bigs sees the member under that big in the tree, the new link starting Official"
      : "Confirm a member with Edit the family tree who adds a little with Edit littles sees the little under that member, the new link starting Official";
  test(title, async ({ page }, testInfo) => {
    const w = await world();
    const family = await w.family("Redwood");
    const big = await w.person("Priya");
    const little = await w.person("Alex");
    await lineIn(big, family);
    await lineIn(little, family);
    await signInAs(page, w, "edit-the-family-tree");

    const from = end === "bigs" ? little : big;
    const other = end === "bigs" ? big : little;
    await page.goto(`${TREE}?member=${from.id}`);
    await click(card(page, from));
    await click(
      page.getByRole("button", {
        name: end === "bigs" ? /^Edit bigs/ : /^Edit littles/,
      }),
    );
    const form = dialog(page).filter({
      hasText: new RegExp(`${from.name}['’]s ${end}`),
    });
    await expect(form).toBeVisible();
    await pick(
      page,
      end === "bigs"
        ? /Add a big|Search members/
        : /Add a little|Search members/,
      other,
    );
    await expect(form.getByRole("radio", { name: /^Official/ })).toBeChecked();
    await checkAccessibility(page);
    await shot(page, testInfo, `edit-${end}`);
    await click(form.getByRole("button", { name: "Save" }));
    await expect(page.getByText("Saved.")).toBeVisible();

    await page.goto(`${TREE}?member=${little.id}`);
    await expectBelow(card(page, big), card(page, little));
    await expect(card(page, little)).toHaveAccessibleName(new RegExp(big.name));
    await shot(page, testInfo, `added-by-${end}`);
  });
}

test("Confirm an official big is joined by a solid line and shows the member in that big's family tree, while an unofficial big is joined by a dotted line and changes neither family nor line", async ({
  page,
}, testInfo) => {
  const w = await world();
  const redwood = await w.family("Redwood");
  const oak = await w.family("Oak");
  const teal = await w.family("Teal");
  const hana = await w.person("Hana");
  const uma = await w.person("Uma");
  const oz = await w.person("Oz");
  const tess = await w.person("Tess");
  const liam = await w.person("Liam");
  await lineIn(hana, redwood);
  await lineIn(uma, redwood);
  await lineIn(oz, oak);
  await lineIn(tess, teal);
  await bigOf(hana, liam);
  await bigOf(uma, liam, false);
  await bigOf(oz, liam);
  await bigOf(tess, liam, false);
  await signInAs(page, w);

  await page.goto(`${TREE}?family=${redwood.id}`);
  await expectBelow(card(page, hana), card(page, liam));
  await expect(card(page, uma)).toBeVisible();
  await expect(card(page, liam)).toHaveAccessibleName(
    new RegExp(`${uma.name} \\(unofficial\\)`),
  );
  await expect.poll(() => dashedLines(page)).toBeGreaterThan(0);
  await shot(page, testInfo, "solid-and-dotted");

  await page.goto(`${TREE}?family=${oak.id}`);
  await expectBelow(card(page, oz), card(page, liam));
  expect(await dashedLines(page), "official links are solid").toBe(0);

  await page.goto(`${TREE}?family=${teal.id}`);
  await expect(card(page, tess)).toBeVisible();
  await expect(
    card(page, liam),
    "an unofficial big doesn't bring the member into their family",
  ).toHaveCount(0);

  await profileRow(page, liam, redwood.title, hana);
});

test("Confirm a member without Edit the family tree or Manage families sees no Edit bigs, Edit littles or Manage families buttons", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Redwood");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await lineIn(big, family);
  await bigOf(big, little);
  await signInAs(page, w);

  const none = async () => {
    for (const name of [/^Edit bigs/, /^Edit littles/, /Manage families/]) {
      await expect(control(page, name)).toHaveCount(0);
    }
  };
  await page.goto(`${TREE}?member=${little.id}`);
  await expect(card(page, little)).toBeVisible();
  await none();
  await click(card(page, little));
  await expect(control(page, "View profile")).toBeVisible();
  await none();
  await shot(page, testInfo, "no-edit-buttons");

  await page.goto(`${TREE}?member=${little.id}`);
  await showList(page);
  await expect(control(page, "View profile")).toBeVisible();
  await none();
  await checkAccessibility(page);
});

test("Confirm a member with no official big starts a line named after them, holding everyone below them through official links and nobody linked only unofficially", async ({
  page,
}, testInfo) => {
  const w = await world();
  const root = await w.person("Ben");
  const child = await w.person("Cara");
  const grandchild = await w.person("Gil");
  const friend = await w.person("Fay");
  await bigOf(root, child);
  await bigOf(child, grandchild);
  await bigOf(child, friend, false);
  await signInAs(page, w);

  await profileRow(page, root, "No family", root);
  await expect(page.getByText("No big on record")).toBeVisible();
  await profileRow(page, grandchild, "No family", root);
  await shot(page, testInfo, "line-named-after-first-member");
  await profileRow(page, friend, "No family", friend);
});

test("Confirm a member with Manage families can create a family with a line, move the line to another family and then to No family, and its members' family follows each time", async ({
  page,
}, testInfo) => {
  const w = await world();
  const root = await w.person("Ben");
  const little = await w.person("Alex");
  await bigOf(root, little);
  const oak = await w.family("Oak");
  await signInAs(page, w, "manage-families");
  const redwood = `Redwood${w.t}`;
  const lines = /Lines|who start a line/;
  const save = () =>
    click(page.getByRole("button", { name: /^(Save|Create)/ }));

  await page.goto(FAMILIES);
  await click(control(page, "New family"));
  await expect(page).toHaveURL(new RegExp(`${FAMILIES}/new`));
  await checkAccessibility(page);
  await page.getByLabel("Name").fill(redwood);
  await pick(page, lines, root);
  await shot(page, testInfo, "new-family");
  await save();
  await expect(page).not.toHaveURL(/\/families\/new/);
  // Back finds the form empty, and saving it makes a second family.
  if (!isPhone(page)) {
    const cedar = `Cedar${w.t}`;
    await back(page);
    await expect(page).toHaveURL(new RegExp(`${FAMILIES}/new`));
    await expect(page.getByLabel("Name")).toHaveValue("");
    await page.getByLabel("Name").fill(cedar);
    await save();
    await expect(page).not.toHaveURL(/\/families\/new/);
    const saved = await getDb().$client.query(
      "select name from families where name in ($1, $2)",
      [redwood, cedar],
    );
    expect(saved.rows).toHaveLength(2);
    await getDb().$client.query("delete from families where name = $1", [
      cedar,
    ]);
  }
  await page.goto(FAMILIES);
  await expect(
    page.getByRole("main").getByRole("link", { name: new RegExp(redwood) }),
  ).toBeVisible();
  await profileRow(page, little, `${redwood} family`, root);
  await profileRow(page, root, `${redwood} family`, root);

  await page.goto(`${FAMILIES}/${oak.id}`);
  await pick(page, lines, root);
  await save();
  await expect(page.getByText(/^Saved/)).toBeVisible();
  await profileRow(page, little, oak.title, root);

  await page.goto(`${FAMILIES}/${oak.id}`);
  await click(
    page.getByRole("button", { name: new RegExp(`^Remove .*${root.last}`) }),
  );
  await save();
  await expect(page.getByText(/^Saved/)).toBeVisible();
  await profileRow(page, little, "No family", root);
  await shot(page, testInfo, "moved-to-no-family");
});

test("Confirm a member's profile shows their family, line and every big, and opens the tree on them", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Phoenix");
  const root = await w.person("Ben");
  const priya = await w.person("Priya");
  const hannah = await w.person("Hannah");
  const alex = await w.person("Alex");
  await lineIn(root, family);
  await lineIn(hannah, family);
  await bigOf(root, priya);
  await bigOf(priya, alex);
  await bigOf(hannah, alex);
  await signInAs(page, w);

  const row = await profileRow(page, alex, family.title, root);
  await expect(page.getByRole("main")).toContainText(
    new RegExp(
      `Bigs: (${priya.name}, ${hannah.name}|${hannah.name}, ${priya.name})`,
    ),
  );
  await shot(page, testInfo, "profile-row");
  await click(row);
  await expect(page).toHaveURL(new RegExp(`${TREE}\\?.*member=${alex.id}`));
  await expect(card(page, alex)).toBeInViewport();
  await expect(
    page.getByRole("button", { name: `Family: ${family.name}` }),
  ).toBeVisible();

  await profileRow(page, priya, family.title, root);
  await expect(page.getByRole("main")).toContainText(`Big: ${root.name}`);
});

test("Confirm on desktop choosing a person opens a details panel over the right of the tree, with View profile in their card, while the rest of the tree still works, and Hide details hides it", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones open a sheet instead.");
  const w = await world();
  const family = await w.family("Redwood");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await lineIn(big, family);
  await bigOf(big, little);
  await signInAs(page, w);

  await page.goto(`${TREE}?member=${big.id}`);
  await click(card(page, big));
  const view = control(page, "View profile");
  await expect(view).toBeVisible();
  const viewBox = (await view.boundingBox())!;
  expect(viewBox.x).toBeGreaterThan(1280 * 0.6);
  const facts = await page.getByText("1 little", { exact: true }).boundingBox();
  expect(viewBox.y, "View profile sits in the person card").toBeLessThan(
    facts!.y,
  );
  await checkAccessibility(page);
  await shot(page, testInfo, "details-panel");

  await click(card(page, little));
  await expect(page.getByText("No littles yet")).toBeVisible();
  const before = (await card(page, little).boundingBox())!;
  await click(page.getByRole("button", { name: "Zoom in" }));
  await expect
    .poll(async () => (await card(page, little).boundingBox())!.width)
    .toBeGreaterThan(before.width);

  await click(page.getByRole("button", { name: "Hide details" }));
  await expect(view).toBeHidden();
  await click(page.getByRole("button", { name: "Show details" }));
  await click(view);
  await expect(page).toHaveURL(new RegExp(`/members/${little.id}$`));
});

test("Confirm the Tree view fills the screen with photo, name and PNM class on each person, and Expand covers the whole app until Exit or Esc brings back the same view and person", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Redwood");
  const ben = await w.person("Ben");
  await lineIn(ben, family);
  await signInAs(page, w);
  await page.goto(`${TREE}?member=${ben.id}`);

  const node = card(page, ben);
  await expect(node).toBeVisible();
  // Nobody here has a photo, so the photo's place holds their initials.
  const photo = (await node.getByText("BB", { exact: true }).boundingBox())!;
  const name = (await node.getByText(ben.last).boundingBox())!;
  const pnm = (await node.getByText("Fall 2026").boundingBox())!;
  expect(photo.y).toBeLessThan(name.y);
  expect(name.y).toBeLessThan(pnm.y);

  // The diagram reaches the bottom: the page doesn't scroll, and the zoom
  // buttons in its bottom corner are near the bottom of the screen.
  const height = page.viewportSize()!.height;
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight),
  ).toBeLessThanOrEqual(height + 1);
  const findMe = (await page
    .getByRole("button", { name: "Find me" })
    .boundingBox())!;
  expect(findMe.y + findMe.height).toBeGreaterThan(height - 140);

  if (!isPhone(page)) await click(node);

  // Where the app's own navigation links are, to prove Expand covers them.
  const links = await page.evaluate(() =>
    [...document.querySelectorAll("nav a[href]")].flatMap((a) => {
      const r = a.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      return a.contains(document.elementFromPoint(x, y))
        ? [{ x, y, href: a.getAttribute("href")! }]
        : [];
    }),
  );
  expect(links.length).toBeGreaterThan(0);

  const exit = page.getByRole("button", { name: "Exit" });
  for (const leave of ["Exit", "Escape"]) {
    await click(page.getByRole("button", { name: "Expand" }));
    await expect(exit).toBeVisible();
    await expect(node).toBeVisible();
    const stillShowing = await page.evaluate(
      (points) =>
        points.filter((p) =>
          document
            .elementFromPoint(p.x, p.y)
            ?.closest(`nav a[href="${p.href}"]`),
        ),
      links,
    );
    expect(stillShowing, "Expand covers the app's navigation").toEqual([]);
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
    await checkAccessibility(page);
    await shot(page, testInfo, `expanded-${leave}`);
    if (leave === "Exit") await click(exit);
    else await page.keyboard.press("Escape");
    await expect(exit).toBeHidden();
    await expect(node).toBeVisible();
    await expect(
      page.getByRole("radio", { name: "Tree", exact: true }),
    ).toBeChecked();
    if (!isPhone(page)) {
      await expect(control(page, "View profile")).toBeVisible();
    }
  }
});

test("Confirm choosing Everyone in a family opens a page listing its members, one box per line, grouped by PNM class", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Phoenix");
  const old = await w.person("Ben", { termId: w.LAST_TERM });
  const young = await w.person("Alex");
  const other = await w.person("Chloe");
  await lineIn(old, family);
  await lineIn(other, family);
  await bigOf(old, young);
  await signInAs(page, w);

  await page.goto(`${TREE}?member=${young.id}`);
  await showList(page);
  await click(
    page.getByRole("link", { name: `Everyone in the ${family.title}` }),
  );
  await expect(page).toHaveURL(new RegExp(`${TREE}/everyone/${family.id}`));
  await expect(
    page.getByRole("heading", { name: `Everyone in the ${family.title}` }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "everyone");

  const main = page.getByRole("main");
  const classes = (term: string) =>
    main.getByText(`${term} PNM class`, { exact: true });
  // Top to bottom: the older line, its classes newest first, then the other line.
  const order = [
    main.getByText(new RegExp(`^${lineName(old)}`)),
    classes("Fall 2026").first(),
    main.getByText(young.name, { exact: true }),
    classes("Spring 2026"),
    main.getByText(old.name, { exact: true }),
    main.getByText(new RegExp(`^${lineName(other)}`)),
    classes("Fall 2026").nth(1),
    main.getByText(other.name, { exact: true }),
  ];
  let previous = -1;
  for (const [i, item] of order.entries()) {
    await expect(item).toBeVisible();
    const y = (await item.boundingBox())!.y;
    expect(y, `item ${i} comes after the one before`).toBeGreaterThan(previous);
    previous = y;
  }
});

test("Confirm deleting a family moves its lines to No family and leaves everyone's big in place", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Redwood");
  const root = await w.person("Ben");
  const little = await w.person("Alex");
  await lineIn(root, family);
  await bigOf(root, little);
  await signInAs(page, w, "manage-families");

  await page.goto(`${FAMILIES}/${family.id}`);
  await click(page.getByRole("button", { name: /^Delete family/ }));
  const confirm = dialog(page).filter({
    hasText: `Delete the ${family.title}?`,
  });
  await expect(confirm).toContainText("No family");
  await checkAccessibility(page);
  await shot(page, testInfo, "delete-family");
  await click(confirm.getByRole("button", { name: "Delete family" }));
  await expect(page).toHaveURL(new RegExp(`${FAMILIES}$`));
  await expect(page.getByRole("main")).not.toContainText(family.name);

  await profileRow(page, little, "No family", root);
  await expect(page.getByRole("main")).toContainText(`Big: ${root.name}`);
});

test("Confirm on a phone a member can drag through the tree and open any member's profile from it", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Desktop is covered by the details panel test.");
  const w = await world();
  const family = await w.family("Redwood");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await lineIn(big, family);
  await bigOf(big, little);
  await signInAs(page, w);
  await page.goto(`${TREE}?member=${big.id}`);

  const node = card(page, big);
  await expect(node).toBeVisible();
  const before = (await node.boundingBox())!;
  await page.mouse.move(20, before.y + 20);
  await page.mouse.down();
  await page.mouse.move(110, before.y + 20, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await node.boundingBox())!.x)
    .toBeGreaterThan(before.x + 50);
  await click(page.getByRole("button", { name: "Fit the family" }));

  await click(node);
  const sheet = dialog(page);
  await expect(control(sheet, "View profile")).toBeVisible();
  await click(sheet.getByRole("button", { name: "Close" }));
  await click(card(page, little));
  await expect(sheet).toContainText(little.name);
  await checkAccessibility(page);
  await shot(page, testInfo, "phone-sheet");
  await click(control(sheet, "View profile"));
  await expect(page).toHaveURL(new RegExp(`/members/${little.id}$`));
});

test("Confirm removing a big from the chapter keeps their line and family whole, saying Not in the chapter in the tree, list and details, leaving them out of counts, search and suggestions, with their profile offered only to an officer who may remove members", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Redwood");
  const grandbig = await w.person("Gwen");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  // Their first name is the removed big's last name, so one search finds both.
  const outsider = await w.person(grandbig.last);
  await lineIn(grandbig, family);
  await bigOf(grandbig, big);
  await bigOf(big, little);
  await getDb()
    .update(members)
    .set({ removedAt: new Date() })
    .where(eq(members.id, grandbig.id));

  const tree = `${TREE}?family=${family.id}`;
  const gone = page.getByRole("region", { name: grandbig.name });
  await signInAs(page, w);
  await page.goto(tree);
  await expectBelow(card(page, grandbig), card(page, big));
  await expectBelow(card(page, big), card(page, little));
  await expect(card(page, grandbig)).toContainText("Not in the chapter");
  await expect(card(page, grandbig)).not.toContainText("Fall 2026");
  await expect(card(page, little)).toContainText("Fall 2026");
  await shot(page, testInfo, "removed-big-in-line");

  await click(card(page, grandbig));
  await expect(gone).toContainText("Not in the chapter");
  await expect(control(page, "View profile")).toHaveCount(0);
  await shot(page, testInfo, "removed-big-card");

  // The List view: the same words in the rows, and they aren't counted.
  await page.goto(`${TREE}?member=${big.id}`);
  await showList(page);
  const row = page
    .getByRole("region", { name: "Big and littles" })
    .getByRole("listitem")
    .filter({ hasText: grandbig.name });
  await expect(row).toContainText("Not in the chapter");
  await expect(row).not.toContainText("Fall 2026");
  await shot(page, testInfo, "removed-big-list");
  await page.goto(tree);
  await expect(
    page.getByRole("link", { name: new RegExp(lineName(grandbig)) }),
  ).toContainText(/\b2 members\b/);

  // Find a member offers others in the family, never them.
  const find = page.getByRole("combobox", { name: "Find a member" });
  // By full name: the outsider's name contains the removed big's last name.
  const match = (person: Person) =>
    page.getByRole("option", { name: new RegExp(person.name) });
  await find.fill(big.last);
  await expect(match(big)).toBeVisible();
  await find.fill(grandbig.last);
  await expect(match(big)).toHaveCount(0);
  await expect(match(grandbig)).toHaveCount(0);
  // The list view is remembered; the rest looks at the diagram.
  await click(page.getByRole("radio", { name: "Tree", exact: true }));

  await profileRow(page, little, family.title, grandbig);
  await profileRow(page, big, family.title, grandbig);

  await page.context().clearCookies();
  const officer = await signInAs(page, w, "remove-members");
  await page.goto(tree);
  await click(card(page, grandbig));
  await expect(gone).toContainText("Not in the chapter");
  await expect(control(page, "View profile")).toBeVisible();

  await grantOnly(officer.id, "edit-the-family-tree");
  for (const side of ["bigs", "littles"] as const) {
    await page.goto(`${TREE}?member=${little.id}`);
    await click(card(page, little));
    await click(
      page.getByRole("button", { name: new RegExp(`^Edit ${side}`) }),
    );
    await expect(
      dialog(page).filter({
        hasText: new RegExp(`${little.name}['’]s ${side}`),
      }),
    ).toBeVisible();
    const search = page
      .getByRole("combobox", {
        name: side === "bigs" ? /Add a big|Search/ : /Add a little|Search/,
      })
      .last();
    await click(search);
    // The removed big's last name is also how the outsider's name starts, so
    // this search would offer both: once the outsider is offered, the results
    // are in and the big has been left out of them. On a phone the sheet's
    // own search may not be up when the first text is typed, so typing and
    // looking repeat together.
    await expect(async () => {
      await search.fill(grandbig.last);
      await expect(match(outsider)).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await expect(match(grandbig)).toHaveCount(0);
  }
});

test("Confirm a deleted account is shown as Former member in their line, its name nowhere in the tree and no profile offered", async ({
  page,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Redwood");
  const grandbig = await w.person("Gwen");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await lineIn(grandbig, family);
  await bigOf(grandbig, big);
  await bigOf(big, little);
  await getDb()
    .update(members)
    .set({ removedAt: new Date(), deletedAt: new Date() })
    .where(eq(members.id, grandbig.id));
  await signInAs(page, w);

  const former = card(page, { ...grandbig, name: "Former member" });
  const expectNameNowhere = async () => {
    await expect(page.locator("body")).not.toContainText(grandbig.last);
    const html = await page.content();
    expect(html).not.toContain(grandbig.name);
    expect(html).not.toContain(grandbig.last);
  };

  await page.goto(`${TREE}?family=${family.id}`);
  await expectBelow(former, card(page, big));
  await expectBelow(card(page, big), card(page, little));
  await expect(former).toContainText("Not in the chapter");
  await expectNameNowhere();
  await shot(page, testInfo, "deleted-big-in-line");

  await click(former);
  await expect(
    page.getByRole("region", { name: "Former member", exact: true }),
  ).toContainText("Not in the chapter");
  await expect(control(page, "View profile")).toHaveCount(0);
  await expectNameNowhere();
  await shot(page, testInfo, "deleted-big-card");

  await page.goto(`/members/${big.id}`);
  await expect(page.getByRole("main")).toContainText("Big: Former member");
});

test("Confirm on a tablet the diagram keeps the member's zoom and place when the tablet is turned and turned back", async ({
  page,
}) => {
  test.skip(!isPhone(page), "Sets a tablet's widths itself, with touch.");
  const w = await world();
  const family = await w.family("Redwood");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await lineIn(big, family);
  await bigOf(big, little);
  await signInAs(page, w);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto(`${TREE}?member=${big.id}`);

  const node = card(page, big);
  const diagram = page.getByRole("group", { name: "Family tree diagram" });
  /** The card's size and its place in the diagram, as the member sees them. */
  const seen = async () => {
    const [box, around] = [
      (await node.boundingBox())!,
      (await diagram.boundingBox())!,
    ];
    return [box.width, box.x - around.x, box.y - around.y].map(Math.round);
  };
  await expect(node).toBeVisible();
  const opened = await seen();

  await click(page.getByRole("button", { name: "Zoom in" }));
  const { x, y, height } = (await diagram.boundingBox())!;
  await page.mouse.move(x + 20, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 110, y + height / 2 + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(seen).not.toEqual(opened);
  const left = await seen();

  // Desktop's cards are shorter, so their height says the page has redrawn.
  for (const [width, high, cardHeight] of [
    [1180, 820, 120],
    [820, 1180, 128],
  ] as const) {
    await page.setViewportSize({ width, height: high });
    await expect
      .poll(() => node.evaluate((el) => (el as HTMLElement).offsetHeight))
      .toBe(cardHeight);
    await expect.poll(seen, `zoom and place at ${width}px`).toEqual(left);
  }
});

test("Confirm on a phone the List view shows the same path and the same littles before the page's scripts run as after", async ({
  context,
  page,
  baseURL,
}) => {
  test.skip(!isPhone(page), "A phone's shorter path and one generation.");
  const w = await world();
  const family = await w.family("Redwood");
  const people = [];
  for (const first of ["Ana", "Ben", "Cal", "Dee", "Eve", "Fay", "Gus"]) {
    people.push(await w.person(first));
  }
  await lineIn(people[0]!, family);
  for (let i = 1; i < people.length; i++) {
    await bigOf(people[i - 1]!, people[i]!);
  }
  // Fifth in the line, so the path is long, with two generations below.
  const [, , , , member, little, grandlittle] = people;
  await signInAs(page, w);
  await context.addCookies([
    { name: "family-tree-view", value: "list", url: baseURL! },
  ]);

  const { tab, runScripts } = await openWithoutScripts(
    context,
    `${TREE}?member=${member!.id}`,
  );
  const path = tab
    .getByRole("navigation", { name: "Where you are in the tree" })
    .filter({ visible: true });
  const rows = tab
    .getByRole("region", { name: "Big and littles" })
    .filter({ visible: true });
  await expect(rows).toContainText(little!.name);
  const drawn = [await path.innerText(), await rows.innerText()];

  runScripts();
  // The "..." only answers once the page runs.
  const more = path.getByRole("button", { name: /^Show \d+ more$/ });
  const menu = tab.getByRole("menu");
  await answers(more, menu);
  await closeAgain(tab, menu);
  await expect(rows).not.toContainText(grandlittle!.name);

  expect(drawn).toEqual([await path.innerText(), await rows.innerText()]);
});
