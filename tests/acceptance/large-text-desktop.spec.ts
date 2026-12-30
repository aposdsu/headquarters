import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { bigOf, lineIn, world as familyWorld } from "./family-tree-helpers";
import { boxOf, enlarge } from "./large-text-helpers";
import { expectUnderlined } from "./link-underline-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { makeFormTask, makeOfficer, newAudience } from "./task-forms-helpers";

// Desktop pages with a side column, browser dropdowns, drop areas and the long
// text editor, with text at twice its size or a bar over the page.

needsDatabase();

const main = (page: Page) => page.getByRole("main");

const LAPTOP = { width: 1024, height: 768 };
const skipOnPhone = (page: Page) =>
  test.skip(isPhone(page), "Sets its own width");

test("Confirm at 1024px and 200% Search gives its results the page and opens the filters from a Filter button beside Sort, and keeps the filters' column at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  await signIn(context, SEEDED.plain);
  await page.setViewportSize(LAPTOP);
  await page.goto("/search?q=a&types=members,events");

  const column = main(page).getByRole("heading", {
    name: "Filter",
    exact: true,
  });
  const filter = main(page).getByRole("button", { name: /^Filter/ });
  const members = main(page).getByRole("heading", { name: /^Members/ });
  await expect(members).toBeVisible();
  await expect(column).toBeVisible();
  await expect(filter).toHaveCount(0);

  await enlarge(page, "page");
  await expect(column).toBeHidden();
  await expect(filter).toBeVisible();
  const sort = main(page).getByRole("button", { name: /^Sort/ });
  const [a, b] = [await boxOf(sort), await boxOf(filter)];
  expect(
    Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2),
    "Filter is beside Sort",
  ).toBeLessThanOrEqual(4);
  const results = await boxOf(members);
  expect(results.right - results.left, "the results").toBeGreaterThanOrEqual(
    478,
  );
  await shot(page, testInfo, "large-search-desktop");

  await click(filter);
  // The dropdown sits inside its label, so only its role's name is its own.
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Member status", exact: true })
    .selectOption({ label: "Alumni" });
  await expect(
    main(page).getByRole("button", { name: /Member status Alumni/ }),
  ).toBeVisible();
});

test("Confirm at 1024px and 200% the event form is one column with the right column's sections last and Cancel and Create event in the header, and two columns at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  await signIn(context, SEEDED.exec);
  await page.setViewportSize(LAPTOP);
  await page.goto("/events/new");

  const title = main(page)
    .getByLabel(/^Title/)
    .first();
  const location = main(page).getByRole("textbox", {
    name: "Location",
    exact: true,
  });
  const description = main(page).getByRole("textbox", { name: "Description" });
  const reminder = main(page).getByRole("combobox", {
    name: "Reminder",
    exact: true,
  });
  const heading = (name: string) =>
    main(page).getByRole("heading", { name, exact: true });
  const right = [
    "Visibility and sign-up access",
    "Organiser and chairs",
    "Sign-up limit and lock",
    "Reminder",
  ];
  const first = heading(right[0]!);
  await expect(first).toBeVisible();
  const [at, beside] = [
    await boxOf(location),
    await boxOf(first.locator("..")),
  ];
  expect(beside.left, "normal size: two columns").toBeGreaterThan(at.right);
  expect(
    Math.abs(beside.right - beside.left - 320),
    "normal size: the right column",
  ).toBeLessThanOrEqual(1);

  await enlarge(page, "page");
  const mainColumn = [await boxOf(location), await boxOf(description)];
  const mainEnd = Math.max(...mainColumn.map((box) => box.bottom));
  for (const name of right) {
    const section = await boxOf(heading(name).locator(".."));
    expect
      .soft(section.top, `${name}: after the main column`)
      .toBeGreaterThan(mainEnd);
    expect
      .soft(Math.abs(section.left - mainColumn[0]!.left), `${name}: one column`)
      .toBeLessThanOrEqual(2);
  }
  for (const [name, field] of [
    ["Title", title],
    ["Location", location],
    ["Description", description],
    ["Reminder", reminder],
  ] as const) {
    const box = await boxOf(field);
    expect
      .soft(box.right - box.left, `${name}: width`)
      .toBeGreaterThanOrEqual(478);
    expect
      .soft(box.right - box.left, `${name}: width`)
      .toBeLessThanOrEqual(642);
  }
  const titleTop = (await boxOf(title)).top;
  for (const button of [
    control(main(page), /^Cancel$/),
    main(page).getByRole("button", { name: "Create event", exact: true }),
  ]) {
    const shown = button.filter({ visible: true });
    await expect(shown).toHaveCount(1);
    expect((await boxOf(shown)).bottom, "in the header").toBeLessThanOrEqual(
      titleTop,
    );
  }
  await shot(page, testInfo, "large-event-form-desktop");
});

/**
 * How tall the dropdown is, and how tall its chosen words are at its width,
 * in whole pixels so a dialog still settling can't change a height by a fraction.
 */
const chosen = (select: Locator) =>
  select.evaluate((el: HTMLSelectElement) => {
    const style = getComputedStyle(el);
    const probe = document.createElement("div");
    probe.style.font = style.font;
    probe.style.overflowWrap = "break-word";
    probe.style.width = `${el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)}px`;
    probe.textContent = "Ag";
    document.body.append(probe);
    const line = Math.round(probe.getBoundingClientRect().height);
    probe.textContent = el.selectedOptions[0]!.text;
    const words = Math.round(probe.getBoundingClientRect().height);
    probe.remove();
    return {
      height: Math.round(el.getBoundingClientRect().height),
      words,
      line,
    };
  });

/**
 * A long value wraps inside a taller field at 200% and not at normal size,
 * chosen by `selectOption`; typing still chooses another.
 */
async function expectWraps(
  page: Page,
  open: () => Promise<Locator>,
  short: string,
  long: string,
) {
  let select = await open();
  await select.selectOption({ label: short });
  const normal = await chosen(select);
  await select.selectOption({ label: long });
  const normalLong = await chosen(select);
  expect(normalLong.words, "normal size: one line").toBeLessThan(
    normalLong.line * 1.5,
  );
  expect(normalLong.height, "normal size: its height").toBe(normal.height);

  await page.reload();
  await enlarge(page, "page");
  select = await open();
  await select.selectOption({ label: short });
  // The reload kept the long choice in the address; wait for the short one to show.
  await expect
    .poll(async () => {
      const now = await chosen(select);
      return now.words < now.line * 1.5;
    })
    .toBe(true);
  const before = await chosen(select);
  await select.selectOption({ label: long });
  await expect
    .poll(async () => (await chosen(select)).height, {
      message: "the field is taller",
    })
    .toBeGreaterThan(before.height);
  const after = await chosen(select);
  expect(after.words, "more than one line").toBeGreaterThan(after.line * 1.5);
  expect(after.height, "all its lines show").toBeGreaterThanOrEqual(
    after.words,
  );

  await select.focus();
  await page.keyboard.type(short.slice(0, 4));
  await expect(select.locator("option:checked")).toHaveText(short);
  await expect
    .poll(async () => (await chosen(select)).height)
    .toBe(before.height);
}

test("Confirm a long value in the audit log's Type dropdown shows whole on more lines at 200%", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Runs once, at a phone's width.");
  // The longest Type is "Google Drive file", which only wraps at the narrowest phones.
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");
  await expectWraps(
    page,
    async () => {
      await click(page.getByRole("button", { name: /^Filter/ }));
      return page
        .getByRole("dialog", { name: "Filter the audit log" })
        .getByLabel("Type", { exact: true });
    },
    "Member",
    "Google Drive file",
  );
  await shot(page, testInfo, "large-audit-kind");
});

test("Confirm a long value in the Members filter's Family dropdown shows whole on more lines at 200%", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Runs once, at a phone's width.");
  const w = await familyWorld();
  const viewer = await w.person("Vic", { signIn: true });
  const little = await w.person("Ann");
  const long = await w.family("Northern Lights Expedition ");
  const short = await w.family("Elm");
  await bigOf(viewer, little);
  await lineIn(viewer, long);
  await signIn(context, viewer.email);
  await page.goto("/members");
  await expectWraps(
    page,
    async () => {
      await click(main(page).getByRole("button", { name: /^Filter/ }));
      return page
        .getByRole("dialog")
        .getByRole("combobox", { name: /^Family/ });
    },
    short.name,
    long.name,
  );
  await shot(page, testInfo, "large-members-family");
});

test("Confirm the words that choose a file in a form's file question, the Add file dialog and the upload field are underlined", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones have buttons and no drop area.");
  await page.goto("/test/components/import");
  await expectUnderlined(
    page,
    page
      .getByTestId("file-field-empty")
      .getByRole("button", { name: "choose a file", exact: true }),
  );

  const officer = await makeOfficer();
  const { member } = await newAudience();
  const task = await makeFormTask({
    officer,
    members: [member],
    questions: [{ kind: "file", label: "Transcript", required: true }],
  });
  await signIn(context, member.email);
  await page.goto(`/tasks/${task.id}/answer`);
  await expectUnderlined(
    page,
    main(page).getByRole("button", { name: "choose a file", exact: true }),
  );

  await context.clearCookies();
  await signIn(context, SEEDED.exec);
  await page.goto("/events/new");
  await click(page.getByRole("button", { name: "Add file" }).first());
  await expectUnderlined(
    page,
    page
      .getByRole("dialog", { name: "Add file" })
      .getByRole("button", { name: "choose files", exact: true }),
  );
});

/** The editor's box, the cursor's line, and the room the bars leave. */
const places = (editor: Locator) =>
  editor.evaluate((el) => {
    let box: Element = el;
    while (!box.querySelector('[role="toolbar"]')) box = box.parentElement!;
    const { top, bottom } = box.getBoundingClientRect();
    const selection = getSelection()!;
    const cursor = selection.rangeCount
      ? selection.getRangeAt(0).getBoundingClientRect()
      : null;
    const bar = document.querySelector("[data-app-bar]")!;
    const low = [...document.querySelectorAll("[data-bottom-bar]")]
      .map((b) => b.getBoundingClientRect())
      .filter((b) => b.height > 0)
      .map((b) => b.top);
    return {
      top,
      bottom,
      cursorTop: cursor?.top ?? 0,
      cursorBottom: cursor?.bottom ?? 0,
      under: bar.getBoundingClientRect().bottom,
      floor: Math.min(window.innerHeight, ...low),
    };
  });

for (const [size, text] of [
  [
    "long",
    Array.from({ length: 30 }, (_, i) => `Bring thing ${i + 1}`).join("\n"),
  ],
  ["short", "Bring water"],
] as const) {
  test(`Confirm Shift+Tab back into an event's ${size} description on a tablet never leaves its box's top or the cursor's line under the app bar`, async ({
    context,
    page,
  }, testInfo) => {
    skipOnPhone(page);
    await signIn(context, SEEDED.exec);
    await page.setViewportSize({ width: 768, height: 700 });
    await page.goto("/events/new");
    const editor = main(page).getByRole("textbox", { name: "Description" });
    await click(editor);
    await editor.pressSequentially(text);
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Tab");
    await expect(editor).not.toBeFocused();

    // Scrolled by hand until the box's top is partly behind the app bar.
    const start = await places(editor);
    await page.evaluate(
      (by) => window.scrollBy(0, by),
      start.top - (start.under - 40),
    );
    expect((await places(editor)).top).toBeLessThan(start.under);
    await page.keyboard.press("Shift+Tab");
    await expect(editor).toBeFocused();

    await expect(async () => {
      const at = await places(editor);
      // The focus ring stands 4px outside the box.
      expect(at.top - 4, "the box's top").toBeGreaterThanOrEqual(at.under - 1);
      expect(at.cursorTop, "the cursor's line").toBeGreaterThanOrEqual(
        at.under,
      );
      expect(at.cursorBottom, "the cursor's line").toBeLessThanOrEqual(
        at.floor,
      );
      if (size === "short") {
        expect(at.bottom, "the box's end").toBeLessThanOrEqual(at.floor + 1);
      }
    }).toPass({ timeout: 5000 });
    await shot(page, testInfo, `back-into-${size}-description`);
  });
}

/** The height of the box drawn around a field: its own, or its wrapper's. */
const boxHeight = (field: Locator) =>
  field.evaluate((el) => {
    let box: Element = el;
    while (!parseFloat(getComputedStyle(box).borderTopWidth))
      box = box.parentElement!;
    return Math.round(box.getBoundingClientRect().height);
  });

for (const [device, width, normal] of [
  ["tablet", 768, 40],
  ["desktop", 1280, 32],
] as const) {
  test(`Confirm a ${device}'s dropdown with a short choice is as tall as a text field beside it, at normal size and at 200%`, async ({
    context,
    page,
  }, testInfo) => {
    skipOnPhone(page);
    await signIn(context, SEEDED.admin);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin/audit");
    // Tablets keep Type and Person in the Filter panel; desktops show them.
    let where: Locator = main(page);
    if (device === "tablet") {
      await click(page.getByRole("button", { name: /^Filter/ }));
      where = page.getByRole("dialog", { name: "Filter the audit log" });
    }
    // A drawn select keeps a hidden <select> in the page, so only visible ones.
    const dropdown = where
      .getByRole("combobox", { name: "Type", exact: true })
      .filter({ visible: true });
    const field = where
      .getByRole("combobox", { name: "Person" })
      .filter({ visible: true });
    await dropdown.selectOption({ label: "Member" });
    await expect(field).toBeVisible();
    await expect.poll(() => boxHeight(dropdown)).toBe(normal);
    await expect.poll(() => boxHeight(field)).toBe(normal);

    await enlarge(page, "page");
    await expect
      .poll(
        async () =>
          Math.abs((await boxHeight(dropdown)) - (await boxHeight(field))),
        { message: "the dropdown and the text field are the same height" },
      )
      .toBeLessThanOrEqual(1);
    await shot(page, testInfo, `large-dropdown-height-${device}`);
  });
}
