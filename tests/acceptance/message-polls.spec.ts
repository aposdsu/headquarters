// Polls on screen: writing one, voting, who voted, ending it and what it's
// called elsewhere. These tests use the test-only page that draws the whole
// Messages page on a stand-in service (Alex Kim is "me"). Who may vote and what
// is counted is tested against the service itself.
import type { Locator, Page } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages?chat=jl";
const QUESTION = "Where should we eat?";
const CALLED = `Poll: ${QUESTION}`;

const log = (page: Page) => page.getByRole("log");
const box = (page: Page) =>
  page.getByRole("textbox", { name: "Message Jordan Lee", exact: true });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog");
const newPoll = (page: Page) =>
  page.getByRole("dialog", { name: "New poll", exact: true });
const question = (page: Page) =>
  newPoll(page).getByRole("textbox", { name: "Question", exact: true });
const option = (page: Page, i: number) =>
  newPoll(page)
    .getByRole("textbox", { name: /^Option/ })
    .nth(i);
/** An option of a sent poll, named by its words and its count. */
const choice = (page: Page, words: string, votes: number) =>
  button(log(page), `${words}, ${votes} ${votes === 1 ? "vote" : "votes"}`);
const item = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });

async function fill(page: Page, asked: string, options: string[]) {
  await question(page).fill(asked);
  for (const [i, words] of options.entries()) {
    if (
      i >=
      (await newPoll(page)
        .getByRole("textbox", { name: /^Option/ })
        .count())
    )
      await click(button(newPoll(page), "Add an option"));
    await option(page, i).fill(words);
  }
}

/** A new poll from the plus menu, sent. */
async function sendPoll(page: Page, asked: string, options: string[]) {
  await click(button(page, "Add photos, a file, an event or a poll"));
  await click(
    button(page.getByRole("dialog", { name: "Add to your message" }), "Poll"),
  );
  await fill(page, asked, options);
  await click(button(newPoll(page), "Send poll"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(log(page).getByText(asked, { exact: true })).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

/** A message's options: press and hold on a phone, a right-click on a computer. */
async function options(page: Page, words: string) {
  const target = log(page).getByText(words, { exact: true });
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  if (!isPhone(page)) {
    await target.click({ button: "right" });
  } else {
    await target.scrollIntoViewIfNeeded();
    const at = (await target.boundingBox())!;
    const point = { x: at.x + 12, y: at.y + at.height / 2 };
    const touches = await page.context().newCDPSession(page);
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point],
    });
    await expect(item(page, "Reply")).toBeVisible();
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await touches.detach();
  }
  await expect(item(page, "Reply")).toBeVisible();
}

async function choose(page: Page, words: string, name: string) {
  await options(page, words);
  await click(item(page, name));
  await expect(item(page, "Reply")).toHaveCount(0);
}

test("Confirm a new poll from the plus menu or /poll says what's missing and sends the question with its options", async ({
  page,
}, testInfo) => {
  await page.goto(PAGE);
  await click(button(page, "Add photos, a file, an event or a poll"));
  await click(
    button(page.getByRole("dialog", { name: "Add to your message" }), "Poll"),
  );
  const form = newPoll(page);
  await expect(
    form.getByText("Everyone in the chat can see who voted for what."),
  ).toBeVisible();
  await expect(
    form.getByRole("checkbox", { name: "People can choose more than one" }),
  ).not.toBeChecked();

  await click(button(form, "Send poll"));
  await expect(form.getByText("Write a question.")).toBeVisible();
  await fill(page, QUESTION, ["Tacos"]);
  await click(button(form, "Send poll"));
  await expect(form.getByText("Add at least two options.")).toBeVisible();
  await fill(page, QUESTION, ["Tacos", "tacos "]);
  await click(button(form, "Send poll"));
  await expect(form.getByText("Two options are the same.")).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "poll-new");

  await fill(page, QUESTION, ["Tacos", "Pho", "Pizza"]);
  await click(button(form, "Send poll"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(log(page).getByText(QUESTION, { exact: true })).toBeVisible();
  await expect(log(page).getByText("Choose one")).toBeVisible();
  for (const words of ["Tacos", "Pho", "Pizza"])
    await expect(choice(page, words, 0)).toBeVisible();
  await expect(log(page).getByText("No votes yet")).toBeVisible();

  await box(page).fill("/poll Pizza?");
  await click(button(page, "Send"));
  await expect(question(page)).toHaveValue("Pizza?");
  await fill(page, "Pizza?", ["Yes", "No"]);
  await click(
    newPoll(page).getByRole("checkbox", {
      name: "People can choose more than one",
    }),
  );
  await click(button(newPoll(page), "Send poll"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(log(page).getByText("Choose any")).toBeVisible();
  await expect(log(page).getByText("/poll Pizza?")).toHaveCount(0);

  await click(choice(page, "Yes", 0));
  await click(choice(page, "No", 0));
  await expect(choice(page, "Yes", 1)).toHaveAttribute("aria-pressed", "true");
  await expect(choice(page, "No", 1)).toHaveAttribute("aria-pressed", "true");
  await expect(log(page).getByText("1 person voted")).toBeVisible();
});

test("Confirm each option is a toggle button that votes, moves and takes back a vote, by keyboard too, and See who voted names people", async ({
  page,
}, testInfo) => {
  await page.goto(PAGE);
  await sendPoll(page, QUESTION, ["Tacos", "Pho"]);
  await expect(choice(page, "Tacos", 0)).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  await click(choice(page, "Tacos", 0));
  await expect(choice(page, "Tacos", 1)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(log(page).getByText("1 person voted")).toBeVisible();

  await click(choice(page, "Pho", 0));
  await expect(choice(page, "Pho", 1)).toHaveAttribute("aria-pressed", "true");
  await expect(choice(page, "Tacos", 0)).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await checkAccessibility(page);
  await shot(page, testInfo, "poll-voted");

  await click(button(log(page), "See who voted"));
  await expect(dialog(page)).toContainText("Pho");
  await expect(dialog(page)).toContainText(/Alex|You/);
  await checkAccessibility(page);
  await shot(page, testInfo, "poll-who-voted");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);

  await click(choice(page, "Pho", 1));
  await expect(choice(page, "Pho", 0)).toHaveAttribute("aria-pressed", "false");
  await expect(log(page).getByText("No votes yet")).toBeVisible();

  await choice(page, "Tacos", 0).focus();
  await page.keyboard.press("Space");
  await expect(choice(page, "Tacos", 1)).toBeFocused();
  await expect(choice(page, "Tacos", 1)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("ArrowDown");
  await expect(choice(page, "Pho", 0)).toHaveAttribute("aria-pressed", "false");
});

test("Confirm you can end your poll with Undo, and a quote, the pinned bar and the list call it by its question", async ({
  page,
}, testInfo) => {
  await page.goto(PAGE);
  await sendPoll(page, QUESTION, ["Tacos", "Pho"]);
  await click(choice(page, "Tacos", 0));
  await expect(choice(page, "Tacos", 1)).toBeVisible();
  const open = button(log(page), /^(Tacos|Pho), \d+ votes?$/).and(
    page.locator(":enabled:not([aria-disabled='true'])"),
  );
  const ended = log(page).getByText("Poll ended", { exact: true });
  await expect(open).toHaveCount(2);

  await choose(page, QUESTION, "End poll");
  await expect(ended).toBeVisible();
  await expect(open).toHaveCount(0);
  await click(button(page, "Undo"));
  await expect(ended).toHaveCount(0);
  await expect(open).toHaveCount(2);

  await choose(page, QUESTION, "End poll");
  await expect(ended).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(log(page).getByText("1 person voted")).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "poll-ended");

  await options(page, QUESTION);
  await expect(item(page, "Edit")).toHaveCount(0);
  await click(item(page, "Pin for everyone"));
  await expect(button(page, /^Pinned\b/)).toContainText(CALLED);

  await choose(page, QUESTION, "Reply");
  await box(page).fill("Tacos for me");
  await click(button(page, "Send"));
  await expect(button(log(page), `In reply to You: ${CALLED}`)).toBeVisible();

  // The last message is what the list shows, so this one is a poll.
  await sendPoll(page, "Who's driving?", ["Me", "Not me"]);
  if (isPhone(page)) await click(button(page, /^Back/));
  await expect(
    page
      .getByRole("region", { name: "Messages", exact: true })
      .getByRole("link", { name: /^Jordan Lee/ }),
  ).toContainText("Poll: Who's driving?");
  await shot(page, testInfo, "poll-in-list");
});
