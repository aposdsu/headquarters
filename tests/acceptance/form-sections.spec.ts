import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { asc, eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { taskFormSections } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  makeFormTask,
  makeOfficer,
  newAudience,
  readQuestions,
  readSubmissions,
  type Person,
} from "./task-forms-helpers";
import {
  END,
  FIRST_LINE,
  closePreview,
  footerButton,
  left,
  openFormPreview,
  serverActions,
} from "./task-forms-preview-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  WAYS,
  expectNothingLeft,
  signOut,
  storedInBrowser,
} from "./sign-out-helpers";
import { LAST_TERM } from "./roster-helpers";
import { asksBeforeLeaving, recordDialogs } from "./sign-out-helpers";

// Sections and branching in task forms, screens: building them in the form editor
// (/tasks/{id}/form) and filling the form in (/tasks/{id}/answer). The rules
// (what is refused, what is required) are in form-sections.test.ts.
//
// What the tests expect on screen (the words come from the design):
// - filling in: "Section 1 of 3" above the title, the section's title as the page
//   title, a button naming the next section ("Next: Tax forms"), "Back" from the
//   second section on, and "Send answers" on the last. A branch that skips a
//   section leaves it out of the count. Unsent answers survive a reload;
// - the editor: "Add section" beside "Add question"; each section box is headed
//   "Section 2 of 3" and has a "Section title" field and an "After this section"
//   select ("Go to the next section", "Go to section 3: Finish", "Submit form");
//   a multiple choice question in a form with sections has the switch "Go to a
//   section based on the answer", which gives each option a select ("Next
//   section", "Section 2: Tax forms", "Submit form");
// - a loop is refused with "Section 3 can't go back to section 1. Choose a later
//   section or Submit form.";
// - a section's description: the editor's "Description (Optional)" field in each
//   section box, between "Section title" and "After this section", and on the
//   member's form under the section's title, keeping its line breaks. A section
//   without one adds no element there.

needsDatabase();

const TITLES = ["About you", "Tax forms", "Finish"] as const;

const title = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1, exact: true });
const count = (page: Page, n: number, of: number) =>
  page.getByText(`Section ${n} of ${of}`, { exact: true });
const next = (page: Page, name: string) =>
  page.getByRole("button", { name: `Next: ${name}`, exact: true });
const back = (page: Page) => control(page, /^Back$/);
const send = (page: Page) =>
  page.getByRole("button", { name: "Send answers", exact: true });

/** A three-section form; "Yes" to the transfer question skips the tax forms. */
async function makeSectionedTask(
  officer: Person,
  member: Person,
  t: string,
  descriptions: (string | undefined)[] = [],
  /** An optional question under "Tax ID" in the second section. */
  alsoAsked?: string,
) {
  const task = await makeFormTask({
    officer,
    members: [member],
    questions: [],
    title: `Transcript ${t}`,
  });
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const { saveForm } = await import("../../server/actions/tasks.ts");
  const saved = await saveForm(
    getDb(),
    { memberId: officer.id },
    {
      taskId: task.id,
      sections: [
        {
          id: a,
          title: TITLES[0],
          description: descriptions[0],
          nextSectionId: b,
        },
        {
          id: b,
          title: TITLES[1],
          description: descriptions[1],
          nextSectionId: c,
        },
        {
          id: c,
          title: TITLES[2],
          description: descriptions[2],
          nextSectionId: null,
        },
      ],
      questions: [
        { sectionId: a, kind: "short", label: "Full name", required: true },
        {
          sectionId: a,
          kind: "choice",
          label: "Transfer student",
          required: true,
          options: [{ label: "Yes", goTo: c }, { label: "No" }],
        },
        { sectionId: b, kind: "short", label: "Tax ID", required: true },
        ...(alsoAsked
          ? [{ sectionId: b, kind: "short" as const, label: alsoAsked }]
          : []),
        { sectionId: c, kind: "short", label: "Signature", required: true },
      ],
    },
  );
  if (!saved.ok) throw new Error(`saveForm: ${JSON.stringify(saved)}`);
  return { id: task.id, title: task.title };
}

/** The saved sections in order. */
const readSections = (taskId: string) =>
  getDb()
    .select({
      id: taskFormSections.id,
      title: taskFormSections.title,
      next: taskFormSections.nextSectionId,
      description: taskFormSections.description,
    })
    .from(taskFormSections)
    .where(eq(taskFormSections.taskId, taskId))
    .orderBy(asc(taskFormSections.position));

/** The answers sent, by question label. */
async function sentAnswers(taskId: string) {
  const questions = await readQuestions(taskId);
  const [row] = await readSubmissions(taskId);
  if (!row) return null;
  return Object.fromEntries(
    Object.entries(row.answers as Record<string, string>).map(([id, value]) => [
      questions.find((q) => q.id === id)!.label,
      value,
    ]),
  );
}

test("Confirm a member fills in a form section by section, with the count, Back, and their unsent answers kept through a reload", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);

  await expect(title(page, "About you")).toBeVisible();
  await expect(count(page, 1, 3)).toBeVisible();
  await expect(page.getByLabel("Tax ID")).toBeHidden();
  await expect(send(page)).toHaveCount(0);
  await page.getByLabel("Full name").fill("Alex Kim");
  await click(page.getByRole("radio", { name: "No", exact: true }));
  await click(next(page, "Tax forms"));

  await expect(title(page, "Tax forms")).toBeVisible();
  await expect(count(page, 2, 3)).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeHidden();
  await page.getByLabel("Tax ID").fill("123");
  await shot(page, testInfo, "form-section-two");
  await click(back(page));

  await expect(title(page, "About you")).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Alex Kim");
  await expect(
    page.getByRole("radio", { name: "No", exact: true }),
  ).toBeChecked();

  // Leave for the task and come back, then reload: nothing sent yet, all kept.
  await page.goto(`/tasks/${task.id}`);
  await page.goto(`/tasks/${task.id}/answer`);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (await title(page, "Tax forms").isVisible()) await click(back(page));
  await expect(page.getByLabel("Full name")).toHaveValue("Alex Kim");
  await expect(
    page.getByRole("radio", { name: "No", exact: true }),
  ).toBeChecked();
  await click(next(page, "Tax forms"));
  await expect(page.getByLabel("Tax ID")).toHaveValue("123");
  expect(await readSubmissions(task.id)).toEqual([]);

  await click(next(page, "Finish"));
  await expect(title(page, "Finish")).toBeVisible();
  await expect(count(page, 3, 3)).toBeVisible();
  await page.getByLabel("Signature").fill("AK");
  await click(send(page));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await expect
    .poll(() => sentAnswers(task.id))
    .toEqual({
      "Full name": "Alex Kim",
      "Transfer student": "No",
      "Tax ID": "123",
      Signature: "AK",
    });
});

test("Confirm picking an answer that goes to a section takes the member there, leaving the skipped section out of the count and not requiring its questions", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);

  await page.getByLabel("Full name").fill("Alex Kim");
  await click(page.getByRole("radio", { name: "Yes", exact: true }));
  await click(next(page, "Finish"));

  await expect(title(page, "Finish")).toBeVisible();
  await expect(count(page, 2, 2)).toBeVisible();
  await expect(page.getByLabel("Tax ID")).toBeHidden();
  await shot(page, testInfo, "form-branch-skips-section");

  // Back goes to the section they came from, not the skipped one.
  await click(back(page));
  await expect(title(page, "About you")).toBeVisible();
  await click(next(page, "Finish"));
  await page.getByLabel("Signature").fill("AK");
  await click(send(page));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await expect
    .poll(() => sentAnswers(task.id))
    .toEqual({
      "Full name": "Alex Kim",
      "Transfer student": "Yes",
      Signature: "AK",
    });
});

/** Adds a short answer, or a multiple choice question when options are given. */
async function addQuestion(page: Page, label: string, options?: string[]) {
  await click(page.getByRole("button", { name: "Add question" }));
  const field = page.getByRole("textbox", { name: "Question", exact: true });
  await expect(field).toHaveValue("");
  await field.fill(label);
  if (!options) return;
  await page
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption({ label: "Multiple choice" });
  for (const option of options) {
    await click(page.getByRole("button", { name: "Add option" }));
    await page
      .getByRole("textbox", { name: /^Option \d+$/ })
      .last()
      .fill(option);
  }
}

test("Confirm an officer builds sections and sends an answer to a later section, and a member filling in the saved form goes there", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: [],
    title: `Transcript ${a.t}`,
  });
  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);

  const addSection = page.getByRole("button", { name: "Add section" });
  await addQuestion(page, "Transfer student", ["Yes", "No"]);
  await click(addSection);
  await addQuestion(page, "Tax ID");
  await click(addSection);
  await addQuestion(page, "Signature");

  const titles = page.getByRole("textbox", { name: "Section title" });
  await expect(titles).toHaveCount(3);
  for (const [i, name] of TITLES.entries()) await titles.nth(i).fill(name);
  for (const n of [1, 2, 3]) {
    await expect(
      page.getByText(`Section ${n} of 3`, { exact: true }),
    ).toBeVisible();
  }

  await click(control(page, /1\. Transfer student/).first());
  await click(
    page.getByRole("switch", { name: "Go to a section based on the answer" }),
  );
  const branches = page.getByRole("combobox").filter({
    has: page.getByRole("option", { name: "Next section", exact: true }),
  });
  await expect(branches).toHaveCount(2);
  await branches.first().selectOption({ label: "Section 3: Finish" });
  await shot(page, testInfo, "form-editor-sections");
  await click(page.getByRole("button", { name: "Save form" }));

  await expect
    .poll(async () => (await readSections(task.id)).map((s) => s.title))
    .toEqual([...TITLES]);
  const [first, second, third] = await readSections(task.id);
  expect([first!.next, second!.next, third!.next]).toEqual([
    second!.id,
    third!.id,
    null,
  ]);

  const memberContext = await browser.newContext(testInfo.project.use);
  try {
    const mp = await memberContext.newPage();
    await signIn(memberContext, a.member.email);
    await mp.goto(`/tasks/${task.id}/answer`);
    await expect(title(mp, "About you")).toBeVisible();
    await click(mp.getByRole("radio", { name: "Yes", exact: true }));
    await click(next(mp, "Finish"));
    await expect(mp.getByLabel("Signature")).toBeVisible();
    await expect(mp.getByLabel("Tax ID")).toBeHidden();
  } finally {
    await memberContext.close();
  }
});

test("Confirm saving a section that goes back to an earlier one is refused in the editor, saying which, and nothing changes", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  const before = await readSections(task.id);
  expect(before).toHaveLength(3);
  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);

  await page
    .getByRole("combobox", { name: "After this section" })
    .nth(2)
    .selectOption({ label: "Go to section 1: About you" });
  await click(page.getByRole("button", { name: "Save form" }));

  await expect(
    page.getByText(
      "Section 3 can't go back to section 1. Choose a later section or Submit form.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "form-loop-refused");
  expect(await readSections(task.id)).toEqual(before);
});

/**
 * The editor's box for one section: the smallest element holding both its
 * heading and its title field, so nothing is read from another section's box.
 */
const sectionBox = (page: Page, n: number) =>
  page
    .locator("div, section, fieldset, li")
    .filter({ has: page.getByText(`Section ${n} of 3`, { exact: true }) })
    .filter({ has: page.getByRole("textbox", { name: "Section title" }) })
    .last();
const descriptionField = (page: Page, n: number) =>
  sectionBox(page, n).getByRole("textbox", {
    name: /^Description\s*\(?Optional\)?$/,
  });

/** Whether a text box is tall enough to show all of its text without scrolling. */
const allInSight = (field: Locator) =>
  field.evaluate((el) => el.scrollHeight <= el.clientHeight);

const top = async (target: Locator) => (await target.boundingBox())!.y;

test("Confirm each section's box has an optional Description field, and what an officer saves there is still there when the form is opened again, until they remove it", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);

  for (const n of [1, 2, 3]) {
    const box = sectionBox(page, n);
    const field = descriptionField(page, n);
    await expect(field).toHaveValue("");
    await expect(box.getByText("Optional")).toBeVisible();
    const sectionTitle = box.getByRole("textbox", { name: "Section title" });
    const after = box.getByRole("combobox", { name: "After this section" });
    expect(await top(field)).toBeGreaterThan(await top(sectionTitle));
    expect(await top(field)).toBeLessThan(await top(after));
  }

  const first = "Bring your passport.\nCopies are fine.";
  const third = "Sign with your full name.";
  await descriptionField(page, 1).fill(first);
  await descriptionField(page, 3).fill(third);
  expect(await allInSight(descriptionField(page, 1))).toBe(true);
  await shot(page, testInfo, "form-editor-section-description");
  const stored = async () =>
    (await readSections(task.id)).map((s) => s.description);
  /** Saving leaves for the task, so the editor is opened again once it has. */
  const saveAndReopen = async () => {
    await click(page.getByRole("button", { name: "Save form" }));
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
    await page.goto(`/tasks/${task.id}/form`);
  };
  await saveAndReopen();
  await expect.poll(stored).toEqual([first, null, third]);
  await expect(descriptionField(page, 1)).toHaveValue(first);
  expect(await allInSight(descriptionField(page, 1))).toBe(true);
  await expect(descriptionField(page, 2)).toHaveValue("");
  await expect(descriptionField(page, 3)).toHaveValue(third);

  await descriptionField(page, 3).fill("");
  await saveAndReopen();
  await expect.poll(stored).toEqual([first, null, null]);
  await expect(descriptionField(page, 1)).toHaveValue(first);
  await expect(descriptionField(page, 3)).toHaveValue("");
});

/** Empty elements between a page's title and a field, which would leave a gap. */
async function emptyElementsBetween(heading: Locator, field: Locator) {
  return heading.evaluate(
    (h, f) =>
      [...document.querySelectorAll("p, div, span, section")]
        .filter(
          (el) =>
            h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
            el.compareDocumentPosition(f!) & Node.DOCUMENT_POSITION_FOLLOWING &&
            !h.contains(el) &&
            !el.contains(f) &&
            !el.firstElementChild &&
            !el.textContent!.trim() &&
            getComputedStyle(el).position === "static" &&
            getComputedStyle(el).display !== "none",
        )
        .map((el) => el.outerHTML),
    await field.elementHandle(),
  );
}

test("Confirm a member reads a section's description under its title, keeping its line breaks, and a section without one has no space for it", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t, [
    "Bring your passport.\nCopies are fine.",
    undefined,
    "Sign with your full name.",
  ]);
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);
  const main = page.getByRole("main");
  const first = main.getByText(/Bring your passport\.\s*Copies are fine\./);
  const third = main.getByText("Sign with your full name.", { exact: true });
  /** The description sits between the section's title and its first question. */
  const under = async (text: Locator, name: string, field: string) => {
    await expect(text).toBeVisible();
    expect(await top(text)).toBeGreaterThan(await top(title(page, name)));
    expect(await top(text)).toBeLessThan(await top(page.getByLabel(field)));
  };

  await expect(title(page, "About you")).toBeVisible();
  await under(first, "About you", "Full name");
  expect(await first.innerText()).toMatch(/passport\.\n+Copies/);
  await expect(third).toHaveCount(0);
  await shot(page, testInfo, "form-section-description");
  await page.getByLabel("Full name").fill("Alex Kim");
  await click(page.getByRole("radio", { name: "No", exact: true }));
  await click(next(page, "Tax forms"));

  await expect(title(page, "Tax forms")).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(third).toHaveCount(0);
  expect(
    await emptyElementsBetween(
      title(page, "Tax forms"),
      page.getByLabel("Tax ID"),
    ),
  ).toEqual([]);
  await page.getByLabel("Tax ID").fill("123");
  await click(next(page, "Finish"));

  await expect(title(page, "Finish")).toBeVisible();
  await under(third, "Finish", "Signature");
  await expect(first).toHaveCount(0);
});

// ---- previewing from the editor --------------------------------------------------

test("Confirm answering in the editor's preview goes to the same sections a member would, following branches saved or not and asking for required answers", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  const before = await readSections(task.id);
  await signIn(context, officer.email);
  const calls = serverActions(page);
  await page.goto(`/tasks/${task.id}/form`);

  let dialog = await openFormPreview(page);
  const nextTo = (name: string) =>
    dialog.getByRole("button", { name: `Next: ${name}`, exact: true });
  const radio = (name: string) =>
    dialog.getByRole("radio", { name, exact: true });
  const onSection = async (name: string, n: number, of: number) => {
    await expect(dialog.getByText(name, { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(`Section ${n} of ${of}`, { exact: true }),
    ).toBeVisible();
  };

  await onSection("About you", 1, 3);
  await click(nextTo("Tax forms"));
  await expect(dialog.getByText("Answer this question.")).toHaveCount(2);
  await onSection("About you", 1, 3);

  await dialog.getByLabel("Full name").fill("Alex Kim");
  await click(radio("No"));
  await click(nextTo("Tax forms"));
  await onSection("Tax forms", 2, 3);
  await expect(footerButton(dialog, "Close")).toHaveCount(0);
  await click(dialog.getByRole("button", { name: "Back", exact: true }));
  await onSection("About you", 1, 3);
  await expect(dialog.getByLabel("Full name")).toHaveValue("Alex Kim");

  await click(radio("Yes"));
  await click(nextTo("Finish"));
  await onSection("Finish", 2, 2);
  await expect(dialog.getByLabel("Tax ID")).toHaveCount(0);
  await shot(page, testInfo, "form-preview-branch");
  // One Back closes it, however far through the form it is.
  await closePreview(page, "Back");
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/form$`));

  // Not saved: the tax forms now end the form instead of going on to the last.
  await page
    .getByRole("combobox", { name: "After this section" })
    .nth(1)
    .selectOption({ label: "Submit form" });
  dialog = await openFormPreview(page);
  await onSection("About you", 1, 2);
  await dialog.getByLabel("Full name").fill("Alex Kim");
  await click(radio("No"));
  await click(nextTo("Tax forms"));
  await onSection("Tax forms", 2, 2);
  await expect(
    dialog.getByRole("button", { name: "Send answers", exact: true }),
  ).toBeVisible();
  await closePreview(page, "Escape");

  expect(calls).toEqual([]);
  expect(await readSections(task.id)).toEqual(before);
});

test("Confirm Send answers at the end of the preview sends nothing and says so, Start again clears the answers, and the editor and the member's own form are untouched", async ({
  context,
  page,
}, testInfo) => {
  // The officer is one of the task's members, so sending would be accepted.
  const officer = await makeOfficer();
  const { t } = await newAudience();
  const task = await makeSectionedTask(officer, officer, t);
  await signIn(context, officer.email);
  const calls = serverActions(page);
  await page.goto(`/tasks/${task.id}/form`);
  const titles = page.getByRole("textbox", { name: "Section title" });
  await titles.nth(2).fill("Sign off");

  const dialog = await openFormPreview(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const send = button("Send answers");
  await dialog.getByLabel("Full name").fill("Alex Kim");
  await click(dialog.getByRole("radio", { name: "No", exact: true }));
  await click(button("Next: Tax forms"));
  await dialog.getByLabel("Tax ID").fill("123");
  await click(button("Next: Sign off"));
  await click(send);
  await expect(dialog.getByText("Answer this question.")).toBeVisible();
  await expect(dialog.getByText(END, { exact: true })).toHaveCount(0);
  await dialog.getByLabel("Signature").fill("AK");
  await click(send);

  await expect(dialog.getByText(END, { exact: true })).toBeVisible();
  await expect(dialog.locator(":focus")).toHaveText(END);
  await expect(dialog.getByText(FIRST_LINE)).toHaveCount(0);
  await expect(dialog.getByText(/Section \d of \d/)).toHaveCount(0);
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(send).toHaveCount(0);
  await expect(page.getByText("Sent.", { exact: true })).toHaveCount(0);
  const again = button("Start again");
  const close = footerButton(dialog, "Close");
  if (isPhone(page)) {
    expect(await top(close)).toBeLessThan(await top(again));
  } else {
    expect(await left(close)).toBeGreaterThan(await left(again));
  }
  await shot(page, testInfo, "form-preview-end");

  await click(again);
  await expect(
    dialog.getByText("Section 1 of 3", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Full name")).toHaveValue("");
  await expect(
    dialog.getByRole("radio", { name: "No", exact: true }),
  ).not.toBeChecked();
  await closePreview(page, "Close");

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/form$`));
  await expect(titles).toHaveCount(3);
  await expect(titles.nth(2)).toHaveValue("Sign off");
  expect(calls).toEqual([]);
  expect(await readSubmissions(task.id)).toEqual([]);

  // Their own form starts at the beginning with nothing filled in.
  await page.goto(`/tasks/${task.id}/answer`);
  await expect(title(page, "About you")).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("");
  await expect(
    page.getByRole("radio", { name: "No", exact: true }),
  ).not.toBeChecked();
});

test("Confirm a section with no title reads Untitled section in the preview, and the button before it just Next", async ({
  context,
  page,
}) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);
  await page.getByRole("textbox", { name: "Section title" }).nth(1).fill("");

  const dialog = await openFormPreview(page);
  await dialog.getByLabel("Full name").fill("Alex Kim");
  await click(dialog.getByRole("radio", { name: "No", exact: true }));
  await click(dialog.getByRole("button", { name: "Next", exact: true }));
  await expect(
    dialog.getByText("Untitled section", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Tax ID")).toBeVisible();
});

test("Confirm Preview doesn't open while sections loop, and the editor says which, as saving does", async ({
  context,
  page,
}) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  await signIn(context, officer.email);
  const calls = serverActions(page);
  await page.goto(`/tasks/${task.id}/form`);
  await page
    .getByRole("combobox", { name: "After this section" })
    .nth(2)
    .selectOption({ label: "Go to section 1: About you" });

  await click(control(page, /^Preview$/));
  await expect(
    page.getByText(
      "Section 3 can't go back to section 1. Choose a later section or Submit form.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls).toEqual([]);
});

for (const way of WAYS) {
  test(`Confirm signing out from ${way} removes a member's unsent form answers from the browser, and Back doesn't bring them back`, async ({
    context,
    page,
  }, testInfo) => {
    test.skip(
      way === "the menu drawer" && !isPhone(page),
      "Only a phone has the menu drawer",
    );
    const a = await newAudience();
    const officer = await makeOfficer();
    const task = await makeSectionedTask(officer, a.member, a.t);
    const typed = [`Private name ${a.t}`, `Private number ${a.t}`];
    await signIn(context, a.member.email);
    await page.goto(`/tasks/${task.id}/answer`);

    await page.getByLabel("Full name").fill(typed[0]!);
    await click(page.getByRole("radio", { name: "No", exact: true }));
    await click(next(page, "Tax forms"));
    await page.getByLabel("Tax ID").fill(typed[1]!);
    await click(next(page, "Finish"));
    await expect(title(page, "Finish")).toBeVisible();
    // The answers really are kept before signing out.
    for (const text of typed) {
      await expect.poll(() => storedInBrowser(page)).toContain(text);
    }

    // Leave by the app's own menu, as a person would, without a reload.
    await click(page.getByRole("link", { name: "Home", exact: true }));
    await expect(page).toHaveURL(/\/$/);
    await signOut(page, way, a.member.lastName);
    await shot(page, testInfo, "signed-out-with-form-draft");

    await expectNothingLeft(page, typed);
    expect(await readSubmissions(task.id)).toEqual([]);
  });
}

test("Confirm a form with sections brings everything typed back on the section the member left, after leaving the page, a reload or closing the tab, and leaving never asks", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t);
  const answer = `/tasks/${task.id}/answer`;
  await signIn(context, a.member.email);
  // Typed in a tab of its own, which is closed at the end.
  const tab = await context.newPage();
  const asked = recordDialogs(tab);
  await tab.goto(answer);
  const stillHere = (p: Page) =>
    p.getByText(/^Your answers from \w{3}, \w{3} \d{1,2} are still here\.$/);

  await tab.getByLabel("Full name").fill("Alex Kim");
  await click(tab.getByRole("radio", { name: "No", exact: true }));
  await click(next(tab, "Tax forms"));
  // Typed and left at once, on the second section.
  await tab.getByLabel("Tax ID").pressSequentially("123-45");
  expect(await asksBeforeLeaving(tab)).toBe(false);

  const expectSecond = async (p: Page) => {
    await expect(title(p, "Tax forms")).toBeVisible();
    await expect(p.getByLabel("Tax ID")).toHaveValue("123-45");
    await expect(stillHere(p)).toBeVisible();
  };
  // Only the first section has Cancel: leave by the menu, or the app bar's way
  // back on a phone.
  await click(
    isPhone(tab)
      ? tab.getByRole("banner").getByRole("link").first()
      : tab
          .getByRole("navigation", { name: "Menu" })
          .getByRole("link", { name: "Home", exact: true }),
  );
  await expect(tab).not.toHaveURL(new RegExp(`/tasks/${task.id}/answer$`));
  await tab.goto(answer);
  await expectSecond(tab);
  await tab.reload();
  await expectSecond(tab);
  await shot(tab, testInfo, "section-answers-still-here");

  await tab.close();
  await page.goto(answer);
  await expectSecond(page);
  await click(back(page));
  await expect(page.getByLabel("Full name")).toHaveValue("Alex Kim");
  expect(asked, "the browser asked before leaving").toEqual([]);
});

test("Confirm What you typed keeps an answer typed in a section later skipped, and leaves out that section's unanswered question, in the box and in what Copy copies", async ({
  context,
  page,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeSectionedTask(officer, a.member, a.t, [], "Employer");
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);

  // Typed into the tax forms, then a changed answer skips that section.
  await page.getByLabel("Full name").fill("Alex Kim");
  await click(page.getByRole("radio", { name: "No", exact: true }));
  await click(next(page, "Tax forms"));
  await page.getByLabel("Tax ID").fill("123-45");
  await click(back(page));
  await click(page.getByRole("radio", { name: "Yes", exact: true }));
  await click(next(page, "Finish"));
  await page.getByLabel("Signature").fill("A. Kim");
  await getDb().$client.query(
    "update tasks set term_id = $2, due_on = '2026-03-01' where id = $1",
    [task.id, LAST_TERM],
  );
  await click(send(page));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  const main = page.getByRole("main");
  // The form just left stays in the page, hidden.
  const shown = (text: string, exact = false) =>
    main.getByText(text, { exact }).filter({ visible: true });
  await expect(
    main.getByRole("heading", { name: "What you typed" }),
  ).toBeVisible();
  await expect(shown("A. Kim", true)).toBeVisible();
  await expect(shown("Alex Kim", true)).toBeVisible();
  // Nothing they wrote is lost, though its section is skipped now.
  await expect(shown("Tax ID", true)).toBeVisible();
  await expect(shown("123-45", true)).toBeVisible();
  await expect(shown("Employer")).toHaveCount(0);
  await expect(shown("No answer")).toHaveCount(0);
  await shot(page, testInfo, "typed-without-skipped-section");
  await click(main.getByRole("button", { name: "Copy" }));
  await expect(page.getByText("Copied.")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("A. Kim");
  expect(copied).toContain("Tax ID");
  expect(copied).toContain("123-45");
  expect(copied).not.toContain("Employer");
  expect(copied).not.toContain("No answer");
});
