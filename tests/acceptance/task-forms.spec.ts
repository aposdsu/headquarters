import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, test, expect } from "../support/test";
import { pick } from "./feature-switches-page-helpers";
import { makeMember } from "./roster-helpers";
import {
  byId,
  inDays,
  insertSubmission,
  makeFormTask,
  makeOfficer,
  newAudience,
  readQuestions,
  readSubmissions,
  sendAnswers,
  setSubmissionState,
  type Question,
} from "./task-forms-helpers";
import {
  END,
  FIRST_LINE,
  closePreview,
  footerButton,
  left,
  openFormPreview,
  previewDialog,
  serverActions,
  top,
} from "./task-forms-preview-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { onePagePdf } from "./test-files";
import { LAST_TERM } from "./roster-helpers";
import {
  expectGone,
  recordDialogs,
  asksBeforeLeaving,
  signOut,
  storedInBrowser,
} from "./sign-out-helpers";
import { expectUnderlined } from "./link-underline-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Forms on tasks, screens: "A form" in the task form's "How it's done", the form
// editor (/tasks/{id}/form), the member's form (/tasks/{id}/answer) and the task
// page after sending. The rules (what is refused, one submission per member,
// when editing stops) are in task-forms.test.ts; with every switch off, the pages
// are in task-forms.switches-off.spec.ts.
//
// Every test makes its own officer, members and task with names no other test
// uses. Forms and answers are seeded with the actions the screens call
// (task-forms-helpers.ts), except the one test that builds a form on screen.
// Approval comes with a later feature, so "approved" is set in the database,
// and a closed task is one in the seeded Spring 2026 term, because the clock
// can't be moved in the browser.
//
// What the tests expect on screen (the words come from the design):
// - the task form's "How it's done" select has the option "A form"; with it chosen
//   the green button reads "Next: build the form" and opens /tasks/{id}/form,
//   whose page title is "Form for <task title>";
// - the editor has a green "Save form", default buttons "Add question" and "Add
//   option", and one question open at a time: its "Question" text field, its
//   "Type" select (Short answer, Paragraph, Multiple choice, Checkboxes,
//   Dropdown, Date), its option text fields named "Option 1", "Option 2" and a
//   "Required" switch. A closed question is a link row "1. Full name". A new form
//   has no questions until "Add question";
// - when members have answered, the editor shows "12 members have sent answers.
//   Removing a question, or changing its type, removes their answers to it,
//   files included.", with their number, and saving such a change asks first;
// - the task page of a form task has the green "Fill in the form" (a link or
//   button) which opens /tasks/{id}/answer; the questions there are fields named
//   by the question, a choice question's options are radios, a checkboxes
//   question's are checkboxes, a dropdown is a select, a date is a date field;
//   "Send answers" sends them and goes back to the task page;
// - an empty required question says "Answer this question." under it, and two or
//   more also say "Answer 2 questions before sending.";
// - after sending, the task page says "Waiting for approval", shows a "Your
//   answers" box and the default button "Edit answers"; once approved it says
//   "Approved" and shows the answers with no way to edit; once closed it says
//   "Closed" with "This task closed on Fri, May 15, so the answers can't change.";
// - the editor's header line has a "Preview" link which opens the member's view of
//   the questions as they are in the editor, saved or not: a sheet from the bottom
//   on phones, a 640px dialog on desktop, titled "Preview". It starts "This is
//   what members see. Nothing you enter here is saved or sent.", then the task's
//   title (or the step indicator and section title) and the member's questions;
// - its footer has the member's green button and "Close" on section 1, "Back"
//   after it. "Send answers" sends nothing: the body then says only "That's the
//   end of the form. Nothing was sent.", with "Start again" and "Close";
// - a file question's buttons are disabled, with "Uploading is off in the
//   preview.". What isn't filled in reads "Untitled question", "Untitled
//   section", "Option 3" (by its place), "No options yet." or "No questions yet.";
// - Close, the x, Escape, the backdrop and Back all close it without asking,
//   putting the focus back on "Preview".

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");
/**
 * The task page's box of what was sent. The form just left can still be in the
 * page for a moment, its text box holding the same words.
 */
const answersBox = (page: Page) =>
  MAIN(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Your answers", exact: true }),
    });

const FORM_QUESTIONS: Question[] = [
  { kind: "short", label: "Full name", required: true },
  { kind: "paragraph", label: "Notes" },
  {
    kind: "choice",
    label: "Shirt size",
    required: true,
    options: [{ label: "S" }, { label: "M" }, { label: "L" }],
  },
];

/** A page for another member, in a context of its own; close the context when done. */
async function asMember(
  browser: Browser,
  testInfo: TestInfo,
  email: string,
  path: string,
) {
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  await signIn(context, email);
  await page.goto(path);
  return { context, page };
}

/** Adds a question in the editor and fills it in. */
async function addQuestion(
  page: Page,
  q: {
    type?: string;
    label: string;
    required?: boolean;
    options?: string[];
  },
) {
  await click(page.getByRole("button", { name: "Add question" }));
  const field = page.getByRole("textbox", { name: "Question", exact: true });
  await expect(field).toBeVisible();
  await field.fill(q.label);
  if (q.type) {
    await page
      .getByRole("combobox", { name: "Type", exact: true })
      .selectOption({ label: q.type });
  }
  for (const option of q.options ?? []) {
    await click(page.getByRole("button", { name: "Add option" }));
    await page
      .getByRole("textbox", { name: /^Option \d+$/ })
      .last()
      .fill(option);
  }
  if (q.required) {
    await click(page.getByRole("switch", { name: "Required" }));
  }
}

test("Confirm an officer creates a task done by a form, builds questions of every type with some required, and the form is saved with the task", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const title = `Transcript ${a.t}`;
  await signIn(context, officer.email);
  await page.goto("/tasks/new");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Due date", { exact: true }).fill(inDays(5));
  const picker = page.getByRole("combobox", {
    name: /Search account types, groups, positions and members/,
  });
  await pick(page, picker, a.type.name, new RegExp(a.type.name));
  await expect(MAIN(page).getByText(/Covers 1 members?/)).toBeVisible();

  await page.getByLabel("How it's done").selectOption({ label: "A form" });
  await expect(
    MAIN(page).getByText(
      "Members fill in a form you build next, and someone approves it.",
    ),
  ).toBeVisible();
  // The person who approves starts on the person making the task.
  await expect(MAIN(page).getByText("Who approves")).toBeVisible();
  await expect(
    MAIN(page).getByText(new RegExp(officer.lastName)).first(),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Next: build the form" }));

  await expect(page).toHaveURL(/\/tasks\/[^/]+\/form$/);
  const taskId = page.url().split("/").at(-2)!;
  await expect(
    page.getByRole("heading", { name: `Form for ${title}`, level: 1 }),
  ).toBeVisible();

  await addQuestion(page, { label: "Full name", required: true });
  await addQuestion(page, { type: "Paragraph", label: "Notes" });
  await addQuestion(page, {
    type: "Multiple choice",
    label: "Shirt size",
    required: true,
    options: ["S", "M", "L"],
  });
  await addQuestion(page, {
    type: "Checkboxes",
    label: "Days you can come",
    options: ["Mon", "Tue"],
  });
  await addQuestion(page, {
    type: "Dropdown",
    label: "Home chapter",
    options: ["Alpha", "Beta"],
  });
  await addQuestion(page, { type: "Date", label: "Graduation date" });
  await shot(page, testInfo, "form-editor");
  await click(page.getByRole("button", { name: "Save form" }));

  await expect
    .poll(async () =>
      (await readQuestions(taskId)).map(({ kind, label, required }) => ({
        kind,
        label,
        required,
      })),
    )
    .toEqual([
      { kind: "short", label: "Full name", required: true },
      { kind: "paragraph", label: "Notes", required: false },
      { kind: "choice", label: "Shirt size", required: true },
      { kind: "checkboxes", label: "Days you can come", required: false },
      { kind: "dropdown", label: "Home chapter", required: false },
      { kind: "date", label: "Graduation date", required: false },
    ]);

  // The member the task is for gets that form, with each question as its own
  // kind of field.
  const member = await asMember(
    browser,
    testInfo,
    a.member.email,
    `/tasks/${taskId}/answer`,
  );
  try {
    const mp = member.page;
    await expect(mp.getByLabel("Full name")).toBeVisible();
    await expect(mp.getByLabel("Notes")).toBeVisible();
    for (const size of ["S", "M", "L"]) {
      await expect(
        mp.getByRole("radio", { name: size, exact: true }),
      ).toBeVisible();
    }
    for (const day of ["Mon", "Tue"]) {
      await expect(
        mp.getByRole("checkbox", { name: day, exact: true }),
      ).toBeVisible();
    }
    await expect(
      mp.getByRole("combobox", { name: /Home chapter/ }).getByRole("option", {
        name: "Beta",
      }),
    ).toHaveCount(1);
    await expect(mp.getByLabel("Graduation date")).toBeVisible();
    await shot(mp, testInfo, "form-for-member");
  } finally {
    await member.context.close();
  }
});

test("Confirm a member opens the task, fills in the form, is stopped and told which required questions are empty, then sends and sees it waiting for approval", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}`);
  await expect(
    page.getByRole("heading", { name: task.title, level: 1 }),
  ).toBeVisible();
  await click(control(page, "Fill in the form").first());
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/answer$`));

  // Nothing filled in: both required questions say so, and so does the page.
  await expect(page.getByLabel("Full name")).toBeVisible();
  await expect(MAIN(page).getByText(/Optional/)).toBeVisible();
  await click(page.getByRole("button", { name: "Send answers" }));
  await expect(MAIN(page).getByText("Answer this question.")).toHaveCount(2);
  await expect(
    page.getByText("Answer 2 questions before sending."),
  ).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveAccessibleDescription(
    /Answer this question\./,
  );
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/answer$`));
  await shot(page, testInfo, "form-required-errors");

  // One answered: only the other one is named.
  await page.getByLabel("Full name").fill("Alex Kim");
  await click(page.getByRole("button", { name: "Send answers" }));
  await expect(MAIN(page).getByText("Answer this question.")).toHaveCount(1);
  await expect(
    page.getByText("Answer 2 questions before sending."),
  ).toHaveCount(0);
  await expect(page.getByLabel("Full name")).not.toHaveAccessibleDescription(
    /Answer this question\./,
  );

  await click(page.getByRole("radio", { name: "M", exact: true }));
  // A Paragraph box shows every line typed into it, without scrolling.
  const notes = page.getByLabel("Notes");
  await notes.fill("Allergic to cats.\nAnd to dogs.");
  expect(await notes.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(
    true,
  );
  await notes.fill("Allergic to cats.");
  await click(page.getByRole("button", { name: "Send answers" }));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  const main = MAIN(page);
  await expect(main.getByText("Waiting for approval").first()).toBeVisible();
  await expect(main.getByText("Your answers", { exact: true })).toBeVisible();
  await expect(answersBox(page).getByText("Alex Kim")).toBeVisible();
  await expect(answersBox(page).getByText("Allergic to cats.")).toBeVisible();
  await expect(control(page, "Edit answers").first()).toBeVisible();
  await shot(page, testInfo, "form-sent");

  // One submission, the member's, holding what they sent.
  const [row, ...others] = await readSubmissions(task.id);
  expect(others).toEqual([]);
  expect(row.memberId).toBe(a.member.id);
  expect(row.state).toBe("submitted");
  expect(Object.values(row.answers as Record<string, string>)).toEqual(
    expect.arrayContaining(["Alex Kim", "M", "Allergic to cats."]),
  );
});

test("Confirm a member edits their answers after sending, the form shows what they sent, and the latest answers replace the earlier ones in their one submission", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, {
      "Full name": "Alex Kim",
      Notes: "First draft.",
      "Shirt size": "S",
    }),
  );

  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}`);
  const main = MAIN(page);
  await expect(main.getByText("First draft.")).toBeVisible();
  await click(control(page, "Edit answers").first());
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/answer$`));
  // What they sent is already in the form.
  await expect(page.getByLabel("Full name")).toHaveValue("Alex Kim");
  await expect(page.getByLabel("Notes")).toHaveValue("First draft.");
  await expect(
    page.getByRole("radio", { name: "S", exact: true }),
  ).toBeChecked();

  await page.getByLabel("Notes").fill("Second draft.");
  await click(page.getByRole("radio", { name: "L", exact: true }));
  await click(page.getByRole("button", { name: "Send answers" }));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await expect(answersBox(page).getByText("Second draft.")).toBeVisible();
  await expect(answersBox(page).getByText("First draft.")).toHaveCount(0);
  await expect(main.getByText("Waiting for approval").first()).toBeVisible();
  await shot(page, testInfo, "form-edited");

  const rows = await readSubmissions(task.id);
  expect(rows).toHaveLength(1);
  expect(Object.values(rows[0].answers as Record<string, string>)).toEqual(
    expect.arrayContaining(["Second draft.", "L"]),
  );
  expect(
    Object.values(rows[0].answers as Record<string, string>),
  ).not.toContain("First draft.");
});

test("Confirm once the answers are approved the member sees them read only, with no way to edit or send again", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, { "Full name": "Alex Kim", "Shirt size": "M" }),
  );
  await setSubmissionState(task.id, a.member, "approved");

  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}`);
  const main = MAIN(page);
  await expect(
    main.getByText("Approved", { exact: true }).first(),
  ).toBeVisible();
  await expect(main.getByText("Alex Kim")).toBeVisible();
  await expect(main.getByText("Waiting for approval")).toHaveCount(0);
  await expect(control(page, "Edit answers")).toHaveCount(0);
  await expect(control(page, "Fill in the form")).toHaveCount(0);
  await shot(page, testInfo, "form-approved");

  // Opening the form by its address doesn't offer sending either.
  await page.goto(`/tasks/${task.id}/answer`);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send answers" })).toHaveCount(
    0,
  );
});

test("Confirm once the task has closed the member sees their answers read only with the closing day, and can't edit them", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
    closed: true,
  });
  await insertSubmission(
    task.id,
    a.member,
    byId(task.questions, { "Full name": "Alex Kim", "Shirt size": "M" }),
  );

  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}`);
  const main = MAIN(page);
  await expect(main.getByText("Closed", { exact: true }).first()).toBeVisible();
  await expect(
    main.getByText(
      /This task closed on \w{3}, \w{3} \d+, so the answers can't change\./,
    ),
  ).toBeVisible();
  await expect(main.getByText("Alex Kim")).toBeVisible();
  await expect(control(page, "Edit answers")).toHaveCount(0);
  await expect(control(page, "Fill in the form")).toHaveCount(0);
  await shot(page, testInfo, "form-closed");

  await page.goto(`/tasks/${task.id}/answer`);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send answers" })).toHaveCount(
    0,
  );
});

test("Confirm an officer opening a form that members have answered sees the warning, and saving a change keeps the answers to the questions that stay", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience("Ann");
  const b = await makeMember({
    firstName: "Bea",
    lastName: `Second${a.t}`,
    signIn: true,
    typeId: a.type.id,
  });
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member, b],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, { "Full name": "Ann Lee", "Shirt size": "M" }),
  );
  await sendAnswers(
    task.id,
    b,
    byId(task.questions, { "Full name": "Bea Fox", "Shirt size": "S" }),
  );

  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);
  await expect(
    page.getByText(
      /2 members have sent answers\. Removing a question, or changing its type, removes their answers to it, files included\./,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "form-editor-with-answers");

  // Rename the first question and save: the change goes through.
  const field = page.getByRole("textbox", { name: "Question", exact: true });
  const row = control(page, /1\. Full name/);
  await expect(field.or(row).first()).toBeVisible();
  if (!(await field.isVisible())) await click(row.first());
  await expect(field).toHaveValue("Full name");
  await field.fill("Legal name");
  await click(page.getByRole("button", { name: "Save form" }));

  await expect
    .poll(async () => (await readQuestions(task.id)).map((q) => q.label))
    .toEqual(["Legal name", "Notes", "Shirt size"]);
  // The question is the same one, so everyone's answer to it is still theirs.
  const nameId = task.questions.find((q) => q.label === "Full name")!.id;
  expect((await readQuestions(task.id)).map((q) => q.id)).toContain(nameId);
  const answers = (await readSubmissions(task.id)).map(
    (r) => (r.answers as Record<string, string>)[nameId],
  );
  expect(answers.sort()).toEqual(["Ann Lee", "Bea Fox"]);
});

test("Confirm a form nobody has answered shows no warning when an officer opens it", async ({
  context,
  page,
}) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);
  await expect(page.getByRole("button", { name: "Save form" })).toBeVisible();
  await expect(page.getByText(/have sent answers/)).toHaveCount(0);
});

test("Confirm a member without Create tasks can't open the form editor", async ({
  context,
  page,
}) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await signIn(context, a.member.email);
  const response = await page.goto(`/tasks/${task.id}/form`);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(response?.status() ?? 0) ||
    REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, "the form editor refuses this member").toBe(true);
  await expect(page.getByRole("button", { name: "Save form" })).toHaveCount(0);
});

test("Confirm a member the task isn't for can't open its form to fill in", async ({
  context,
  page,
}) => {
  const a = await newAudience();
  const stranger = await makeMember({
    firstName: "Sam",
    lastName: `Stranger${a.t}`,
    signIn: true,
  });
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await signIn(context, stranger.email);
  const response = await page.goto(`/tasks/${task.id}/answer`);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(response?.status() ?? 0) ||
    REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, "the form refuses a member it isn't for").toBe(true);
  await expect(page.getByRole("button", { name: "Send answers" })).toHaveCount(
    0,
  );
});

// ---- previewing from the editor --------------------------------------------------

const questionField = (page: Page) =>
  page.getByRole("textbox", { name: "Question", exact: true });

/** Opens a closed question's box in the editor. */
async function openQuestion(page: Page, row: RegExp, label: string) {
  await click(control(page, row).first());
  await expect(questionField(page)).toHaveValue(label);
}

/** A task with a saved form, and its officer signed in. */
async function editorTask(
  context: Parameters<typeof signIn>[0],
  questions: Question[] = FORM_QUESTIONS,
) {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions,
    title: `Transcript ${a.t}`,
  });
  await signIn(context, officer.email);
  return task;
}

test("Confirm Preview in the form editor's header opens the form as a member sees it, in a sheet on phones and a 640px dialog on desktop, and Close or the x closes it", async ({
  context,
  page,
}, testInfo) => {
  const task = await editorTask(context, [
    { kind: "short", label: "Full name", required: true },
    { kind: "paragraph", label: "Notes" },
    {
      kind: "choice",
      label: "Shirt size",
      options: [{ label: "S" }, { label: "M" }],
    },
    {
      kind: "checkboxes",
      label: "Days free",
      options: [{ label: "Monday" }, { label: "Friday" }],
    },
    {
      kind: "dropdown",
      label: "Pledge class",
      options: [{ label: "Alpha" }, { label: "Beta" }],
    },
    { kind: "date", label: "Graduation date" },
  ]);
  await page.goto(`/tasks/${task.id}/form`);

  // The link is in the header, under the title and above the questions.
  const link = control(page, /^Preview$/);
  await expect(link).toBeVisible();
  const y = async (target: ReturnType<typeof control>) =>
    (await target.boundingBox())!.y;
  expect(await y(link)).toBeGreaterThan(
    await y(page.getByRole("heading", { level: 1 })),
  );
  expect(await y(link)).toBeLessThan(
    await y(page.getByRole("button", { name: "Add question" })),
  );
  await expect(
    page.getByText("Members fill this in from the task."),
  ).toBeVisible();
  await expectUnderlined(page, link);
  // Back to the task is in that line on desktop only.
  if (!isPhone(page)) {
    await expectUnderlined(
      page,
      page.getByRole("link", { name: "Back to the task" }),
    );
  }

  const dialog = await openFormPreview(page);
  await expect(
    dialog.getByRole("textbox", { name: "Full name" }),
  ).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: /^Notes/ })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "M" })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "Friday" })).toBeVisible();
  await expect(
    dialog.getByRole("combobox", { name: /^Pledge class/ }),
  ).toBeVisible();
  await expect(dialog.getByLabel(/^Graduation date/)).toBeVisible();
  await expect(dialog).toHaveAccessibleName("Preview");
  await expect(dialog.getByText(FIRST_LINE, { exact: true })).toBeVisible();
  await expect(dialog.getByText(task.title, { exact: true })).toBeVisible();
  const send = dialog.getByRole("button", {
    name: "Send answers",
    exact: true,
  });
  const close = footerButton(dialog, "Close");
  await expect(send).toBeVisible();
  await expect(close).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  // The member's view has none of the editor's controls.
  await expect(
    dialog.getByRole("button", { name: "Add question" }),
  ).toHaveCount(0);

  const view = page.viewportSize()!;
  if (isPhone(page)) {
    // A sheet: the full width, up from the bottom, at most 90% of the screen.
    await expect
      .poll(async () => {
        const box = (await dialog.boundingBox())!;
        return [
          Math.round(box.x),
          Math.round(box.width),
          Math.round(box.y + box.height),
          box.height <= view.height * 0.9 + 1,
        ];
      })
      .toEqual([0, view.width, view.height, true]);
  } else {
    await expect
      .poll(async () => Math.round((await dialog.boundingBox())!.width))
      .toBe(640);
  }
  // The green button is last in the row, or on top where they're stacked. Read
  // once the sheet is in place: it slides up as it opens, so two buttons
  // measured one after the other on the way are at two different moments.
  if (isPhone(page)) {
    expect(await top(send)).toBeLessThan(await top(close));
  } else {
    expect(await left(send)).toBeGreaterThan(await left(close));
  }
  await checkAccessibility(page);
  await shot(page, testInfo, "form-preview");

  await closePreview(page, "Close");
  await openFormPreview(page);
  await closePreview(page, "x");
  await expect(page.getByRole("button", { name: "Save form" })).toBeVisible();
});

test("Confirm the preview shows the editor's unsaved changes and saves nothing, and closing it with Escape leaves them in the editor", async ({
  context,
  page,
}, testInfo) => {
  const task = await editorTask(context);
  const calls = serverActions(page);
  await page.goto(`/tasks/${task.id}/form`);

  await openQuestion(page, /1\. Full name/, "Full name");
  await questionField(page).fill("Legal name");
  await page
    .getByRole("textbox", { name: /^Help text/ })
    .fill("As on your transcript.");
  await openQuestion(page, /2\. Notes/, "Notes");
  await click(page.getByRole("button", { name: "More", exact: true }));
  await click(page.getByRole("menuitem", { name: "Delete" }));
  // Deleting opens the question that took its place.
  await expect(questionField(page)).toHaveValue("Shirt size");
  await click(page.getByRole("button", { name: "Add option" }));
  await page
    .getByRole("textbox", { name: /^Option \d+$/ })
    .last()
    .fill("XL");
  await click(page.getByRole("button", { name: "Add question" }));
  await expect(questionField(page)).toHaveValue("");
  await questionField(page).fill("Graduation year");

  const dialog = await openFormPreview(page);
  await expect(
    dialog.getByRole("textbox", { name: "Legal name" }),
  ).toBeVisible();
  await expect(dialog.getByText("As on your transcript.")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "XL" })).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: /^Graduation year/ }),
  ).toBeVisible();
  await expect(dialog.getByText("Full name")).toHaveCount(0);
  await expect(dialog.getByText("Notes")).toHaveCount(0);
  await shot(page, testInfo, "form-preview-unsaved");
  await closePreview(page, "Escape");

  expect(calls).toEqual([]);
  expect(await readQuestions(task.id)).toEqual(task.questions);
  // As it was left: the new question still open, the others edited.
  await expect(questionField(page)).toHaveValue("Graduation year");
  await expect(control(page, /1\. Legal name/)).toBeVisible();
  await expect(control(page, /2\. Shirt size/)).toBeVisible();
  await expect(control(page, /\d\. Notes/)).toHaveCount(0);

  await click(page.getByRole("button", { name: "Save form" }));
  await expect
    .poll(async () => (await readQuestions(task.id)).map((q) => q.label))
    .toEqual(["Legal name", "Shirt size", "Graduation year"]);
  // Saving is the one call made, so the preview before it made none.
  expect(calls).toHaveLength(1);
});

test("Confirm a file question shows disabled in the preview, uploads nothing, and doesn't stop the officer reaching the end", async ({
  context,
  page,
}, testInfo) => {
  const task = await editorTask(context, [
    { kind: "file", label: "Transcript", required: true },
  ]);
  const calls = serverActions(page);
  await page.goto(`/tasks/${task.id}/form`);
  const dialog = await openFormPreview(page);
  await expect(dialog.getByText("Transcript", { exact: true })).toBeVisible();

  await expect(
    dialog.getByText("Uploading is off in the preview.", { exact: true }),
  ).toBeVisible();
  const buttons = isPhone(page)
    ? ["Take a photo", "Choose file"]
    : ["choose a file"];
  for (const name of buttons) {
    await expect(
      dialog.getByRole("button", { name, exact: true }),
    ).toBeDisabled();
  }
  if (!isPhone(page)) {
    // Nor does dropping a file on the drop area.
    const data = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(["%PDF-1.4"], "dropped.pdf", { type: "application/pdf" }),
      );
      return transfer;
    });
    await dialog
      .getByText(/Drag a file here/)
      .dispatchEvent("drop", { dataTransfer: data });
  }

  // The file pickers are hidden behind the buttons, so they're reached directly:
  // whatever one still accepts a file must not send it anywhere.
  for (const picker of await dialog
    .locator('input[type="file"]:not([disabled])')
    .all()) {
    await picker.setInputFiles({
      name: "transcript.pdf",
      mimeType: "application/pdf",
      buffer: onePagePdf(),
    });
  }
  await shot(page, testInfo, "form-preview-file-question");
  // Required, but there's nothing they could upload, so it counts as answered.
  await click(
    dialog.getByRole("button", { name: "Send answers", exact: true }),
  );
  await expect(dialog.getByText(END, { exact: true })).toBeVisible();
  await closePreview(page, "Escape");

  // Saving comes after any upload the preview could have started.
  await click(page.getByRole("button", { name: "Save form" }));
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  expect(calls).toHaveLength(1);
  const { rows } = await getDb().$client.query(
    "select id from stored_files where belongs_to_type = 'task-submission' and belongs_to_id like $1",
    [`${task.id}:%`],
  );
  expect(rows).toEqual([]);
});

test("Confirm Back closes the preview and stays on the editor with its unsaved changes, and after closing it with the x or Escape one Back leaves the editor", async ({
  context,
  page,
}) => {
  const task = await editorTask(context);
  const taskPage = new RegExp(`/tasks/${task.id}$`);
  const editor = new RegExp(`/tasks/${task.id}/form$`);
  await page.goto(`/tasks/${task.id}`);
  await page.goto(`/tasks/${task.id}/form`);
  await openQuestion(page, /1\. Full name/, "Full name");
  await questionField(page).fill("Legal name");

  await openFormPreview(page);
  await closePreview(page, "Back");
  await expect(page).toHaveURL(editor);
  await expect(questionField(page)).toHaveValue("Legal name");

  await openFormPreview(page);
  await closePreview(page, "x");
  await expect(questionField(page)).toHaveValue("Legal name");
  await page.goBack();
  await expect(page).toHaveURL(taskPage);

  await page.goto(`/tasks/${task.id}/form`);
  await openFormPreview(page);
  await closePreview(page, "Escape");
  await expect(page).toHaveURL(editor);
  await page.goBack();
  await expect(page).toHaveURL(taskPage);
  await expect(previewDialog(page)).toHaveCount(0);
});

test("Confirm closing a preview with answers typed in it never asks to discard them, puts focus back on Preview, and the next preview starts empty", async ({
  context,
  page,
}) => {
  const task = await editorTask(context);
  await page.goto(`/tasks/${task.id}/form`);
  for (const how of ["Close", "x", "Escape", "backdrop", "Back"] as const) {
    await test.step(how, async () => {
      const dialog = await openFormPreview(page);
      const name = dialog.getByRole("textbox", { name: "Full name" });
      await expect(name).toHaveValue("");
      await name.fill("Alex Kim");
      await closePreview(page, how);
      await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/form$`));
    });
  }
});

test("Confirm the preview names what isn't filled in yet, and a choice question with no options doesn't stop the officer reaching the end", async ({
  context,
  page,
}, testInfo) => {
  const task = await editorTask(context, [
    { kind: "short", label: "Full name" },
  ]);
  const calls = serverActions(page);
  await page.goto(`/tasks/${task.id}/form`);
  const type = page.getByRole("combobox", { name: "Type", exact: true });
  const addQuestion = async () => {
    await click(page.getByRole("button", { name: "Add question" }));
    await expect(questionField(page)).toHaveValue("");
  };

  await addQuestion(); // left without a title
  await addQuestion();
  await questionField(page).fill("Shirt size");
  await type.selectOption({ label: "Multiple choice" });
  await click(page.getByRole("button", { name: "Add option" }));
  await page.getByRole("textbox", { name: "Option 1" }).fill("Small");
  await click(page.getByRole("button", { name: "Add option" }));
  await addQuestion();
  await questionField(page).fill("Days free");
  await type.selectOption({ label: "Checkboxes" });
  await click(page.getByRole("switch", { name: "Required" }));

  const dialog = await openFormPreview(page);
  await expect(dialog.getByText("Untitled question")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Small" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Option 2" })).toBeVisible();
  await expect(
    dialog.getByText("No options yet.", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "form-preview-unfinished");
  await click(
    dialog.getByRole("button", { name: "Send answers", exact: true }),
  );
  await expect(dialog.getByText(END, { exact: true })).toBeVisible();
  await closePreview(page, "Escape");
  expect(calls).toEqual([]);
});

test("Confirm the preview of a form with no questions says so and offers only Close", async ({
  context,
  page,
}) => {
  const task = await editorTask(context, []);
  await page.goto(`/tasks/${task.id}/form`);
  const dialog = await openFormPreview(page);
  await expect(
    dialog.getByText("No questions yet.", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Send answers" }),
  ).toHaveCount(0);
  await closePreview(page, "Close");
});

test("Confirm saving a change that removes answers asks first with each question and its count, Cancel changing nothing, while rewording, moving or adding saves at once", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience("Ann");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, {
      "Full name": "Ann Lee",
      Notes: "None.",
      "Shirt size": "M",
    }),
  );
  const answers = async () =>
    Object.values(
      (await readSubmissions(task.id))[0]!.answers as Record<string, string>,
    ).sort();
  const labels = async () => (await readQuestions(task.id)).map((q) => q.label);
  const save = page.getByRole("button", { name: "Save form" });
  const ask = page
    .getByRole("dialog", { name: "Save this form?" })
    .or(page.getByRole("alertdialog", { name: "Save this form?" }));
  await signIn(context, officer.email);

  // Reworded, moved and added to: nothing is lost, so nothing is asked.
  await page.goto(`/tasks/${task.id}/form`);
  await openQuestion(page, /1\. Full name/, "Full name");
  await questionField(page).fill("Legal name");
  await click(page.getByRole("button", { name: "Move down" }));
  await addQuestion(page, { label: "Phone number" });
  await click(save);
  await expect
    .poll(labels)
    .toEqual(["Notes", "Legal name", "Shirt size", "Phone number"]);
  await expect(ask).toHaveCount(0);
  expect(await answers()).toEqual(["Ann Lee", "M", "None."]);

  // One removed and one given another type.
  await page.goto(`/tasks/${task.id}/form`);
  await openQuestion(page, /1\. Notes/, "Notes");
  await click(page.getByRole("button", { name: "More", exact: true }));
  await click(page.getByRole("menuitem", { name: "Delete" }));
  // Deleting a question opens the one that takes its place.
  await expect(questionField(page)).toHaveValue("Legal name");
  await page
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption({ label: "Date" });
  await click(save);

  await expect(ask).toContainText(
    "Answers members sent to these questions are removed, approved ones included. This can't be undone.",
  );
  for (const text of [
    "Notes",
    "Removed · 1 answer",
    "Legal name",
    "Type changed · 1 answer",
    "Nobody is asked to answer again.",
  ]) {
    await expect(ask).toContainText(text);
  }
  await expect(ask).toHaveAccessibleDescription(
    /Answers members sent to these questions are removed, approved ones included\. This can't be undone\./,
  );
  await shot(page, testInfo, "remove-answers-question");
  await click(ask.getByRole("button", { name: "Cancel" }));
  await expect(ask).toBeHidden();
  expect(await labels()).toEqual([
    "Notes",
    "Legal name",
    "Shirt size",
    "Phone number",
  ]);
  expect(await answers()).toEqual(["Ann Lee", "M", "None."]);

  await click(save);
  await click(ask.getByRole("button", { name: "Save and remove answers" }));
  await expect
    .poll(labels)
    .toEqual(["Legal name", "Shirt size", "Phone number"]);
  await expect.poll(answers).toEqual(["M"]);
});

const stillHere = (page: Page) =>
  MAIN(page).getByText(
    /^Your answers from \w{3}, \w{3} \d{1,2} are still here\.$/,
  );

/** A member on the answer page of a form with no sections. */
async function filling(context: BrowserContext, page: Page) {
  const a = await newAudience("Keeps");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);
  return { a, officer, task };
}

async function typeAnswers(page: Page, t: string) {
  const typed = [`Name ${t}`, `Notes ${t}`];
  await page.getByLabel("Full name").fill(typed[0]!);
  await click(page.getByRole("radio", { name: "M", exact: true }));
  // Left last, with the field still focused: nothing waits for it to be left.
  await page.getByLabel("Notes").pressSequentially(typed[1]!);
  return typed;
}

async function expectAnswers(page: Page, typed: string[]) {
  await expect(page.getByLabel("Full name")).toHaveValue(typed[0]!);
  await expect(page.getByLabel("Notes")).toHaveValue(typed[1]!);
  await expect(
    page.getByRole("radio", { name: "M", exact: true }),
  ).toBeChecked();
  await expect(stillHere(page)).toBeVisible();
}

test("Confirm what a member types in a form without sections is all there after Cancel, a reload or closing the tab, and leaving never asks", async ({
  context,
  page,
}, testInfo) => {
  const { a, task } = await filling(context, page);
  const answer = `/tasks/${task.id}/answer`;
  // Typed in a tab of its own, which is closed. The test's page leaves the form.
  await page.goto(`/tasks/${task.id}`);
  const tab = await context.newPage();
  const asked = recordDialogs(tab);
  await tab.goto(answer);
  await expect(tab.getByLabel("Full name")).toBeVisible();
  await expect(stillHere(tab)).toHaveCount(0);

  const typed = await typeAnswers(tab, a.t);
  expect(await asksBeforeLeaving(tab)).toBe(false);
  await click(control(tab, /^Cancel$/).first());
  await expect(tab).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await tab.goto(answer);
  await expectAnswers(tab, typed);
  await shot(tab, testInfo, "answers-still-here");

  await tab.reload();
  await expectAnswers(tab, typed);

  await tab.close();
  await page.goto(answer);
  await expectAnswers(page, typed);
  expect(asked, "the browser asked before leaving").toEqual([]);
});

test("Confirm sending a form clears what was kept on the device, and so does signing out", async ({
  context,
  page,
}, testInfo) => {
  const { a, officer, task } = await filling(context, page);
  const typed = await typeAnswers(page, a.t);
  await click(page.getByRole("button", { name: "Send answers" }));
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await expect.poll(() => storedInBrowser(page)).not.toContain(typed[0]);
  await page.goto(`/tasks/${task.id}/answer`);
  await expect(page.getByLabel("Full name")).toHaveValue(typed[0]!);
  await expect(stillHere(page)).toHaveCount(0);

  const another = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Second ${a.t}`,
  });
  await page.goto(`/tasks/${another.id}/answer`);
  const unsent = await typeAnswers(page, `second ${a.t}`);
  await page.goto("/");
  await signOut(
    page,
    isPhone(page) ? "the menu drawer" : "the account menu",
    a.member.lastName,
  );
  await expectGone(page, unsent);
  await shot(page, testInfo, "kept-answers-gone");
});

test("Confirm a member whose task closed while they were typing gets what they typed to copy, there again on coming back and gone on signing out", async ({
  context,
  page,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { a, task } = await filling(context, page);
  const typed = await typeAnswers(page, a.t);
  // It closes under them: moved to a term that has ended.
  await getDb().$client.query(
    "update tasks set term_id = $2, due_on = '2026-03-01' where id = $1",
    [task.id, LAST_TERM],
  );
  await click(page.getByRole("button", { name: "Send answers" }));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  const main = MAIN(page);
  const expectKept = async () => {
    await expect(
      main.getByRole("heading", { name: "What you typed" }),
    ).toBeVisible();
    for (const text of typed) {
      // The form just left stays in the page, hidden.
      await expect(
        main.getByText(text).filter({ visible: true }),
      ).toBeVisible();
    }
    await expect(
      main.getByText(
        "Only you can see this, on this device, until you sign out.",
      ),
    ).toBeVisible();
  };
  await expect(
    page.getByText("This task closed before your answers were sent."),
  ).toBeVisible();
  await expect(
    page.getByText("Ask an officer if you can still send them."),
  ).toBeVisible();
  await expectKept();
  await shot(page, testInfo, "closed-while-typing");
  await click(main.getByRole("button", { name: "Copy" }));
  await expect(page.getByText("Copied.")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const text of typed) expect(copied).toContain(text);
  expect(await readSubmissions(task.id)).toEqual([]);

  await page.goto("/tasks");
  await page.goto(`/tasks/${task.id}`);
  await expectKept();

  await page.goto("/");
  await signOut(
    page,
    isPhone(page) ? "the menu drawer" : "the account menu",
    a.member.lastName,
  );
  await expectGone(page, typed);
});

test("Confirm answers approved while a member was editing them show as approved, saying once that the changes weren't sent, and the changes return if they're reopened", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience("Late");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: FORM_QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  const sent = `Sent ${a.t}`;
  const edit = `Edited ${a.t}`;
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, { "Full name": sent, "Shirt size": "M" }),
  );
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);
  await page.getByLabel("Full name").fill(edit);

  const actions = await import("../../server/actions/tasks.ts");
  const officerDoes = async (
    action: "approveSubmission" | "reopenSubmission",
  ) => {
    const r = await actions[action](
      getDb(),
      { memberId: officer.id },
      { taskId: task.id, memberId: a.member.id },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
  };
  await officerDoes("approveSubmission");
  await click(page.getByRole("button", { name: "Send answers" }));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  const main = MAIN(page);
  const flash = page.getByText("Your changes weren't sent.");
  await expect(flash).toBeVisible();
  await expect(
    page.getByText(
      "Your answers were approved first. If they're wrong, ask an officer to reopen them.",
    ),
  ).toBeVisible();
  await expect(
    main.getByText("Approved", { exact: true }).first(),
  ).toBeVisible();
  await expect(answersBox(page).getByText(sent)).toBeVisible();
  await expect(answersBox(page).getByText(edit)).toHaveCount(0);
  await shot(page, testInfo, "approved-while-editing");

  await page.reload();
  await expect(main.getByText(sent)).toBeVisible();
  await expect(flash).toHaveCount(0);

  await officerDoes("reopenSubmission");
  await page.reload();
  await click(control(page, "Edit answers").first());
  await expect(page.getByLabel("Full name")).toHaveValue(edit);
});

/** Moves the task to a term that has ended, so it has closed. */
const closeTask = (taskId: string) =>
  getDb().$client.query(
    "update tasks set term_id = $2, due_on = '2026-03-01' where id = $1",
    [taskId, LAST_TERM],
  );

async function expectClosedWithTyped(page: Page, typed: string) {
  const main = MAIN(page);
  await expect(
    page.getByText("This task closed before your answers were sent."),
  ).toBeVisible();
  await expect(
    main.getByRole("heading", { name: "What you typed" }),
  ).toBeVisible();
  // The form just left stays in the page, hidden.
  await expect(
    main.getByText(typed, { exact: true }).filter({ visible: true }),
  ).toBeVisible();
}

test("Confirm an edit refused because the task closed is still shown, as what you typed, after an officer approves the answers sent earlier", async ({
  context,
  page,
}, testInfo) => {
  const { a, officer, task } = await filling(context, page);
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, { "Full name": "First", "Shirt size": "M" }),
  );
  const edit = `Edit ${a.t}`;
  await page.reload();
  await page.getByLabel("Full name").fill(edit);
  await closeTask(task.id);
  await click(page.getByRole("button", { name: "Send answers" }));
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await expectClosedWithTyped(page, edit);

  const { approveSubmission } = await import("../../server/actions/tasks.ts");
  const r = await approveSubmission(
    getDb(),
    { memberId: officer.id },
    { taskId: task.id, memberId: a.member.id },
  );
  expect(r).toMatchObject({ ok: true });
  await page.reload();
  await expectClosedWithTyped(page, edit);
  await shot(page, testInfo, "closed-edit-after-approval");
});

test("Confirm answers typed in one browser after they were sent from another, on a task that then closed, still end on the task page with what was typed", async ({
  context,
  page,
}) => {
  const { a, task } = await filling(context, page);
  const here = `Typed here ${a.t}`;
  await page.getByLabel("Full name").fill(here);
  await click(page.getByRole("radio", { name: "M", exact: true }));
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, { "Full name": "Sent elsewhere", "Shirt size": "S" }),
  );
  await closeTask(task.id);

  await click(page.getByRole("button", { name: "Send answers" }));

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await expectClosedWithTyped(page, here);
});
