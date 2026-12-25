// Turning off a member's sending from a report, against the messages service
// running beside HQ: the member has a chat open and, without reloading, loses
// the box and the controls to react and vote within a minute, keeps what they
// could read, and gets the box back when it is turned on.
//
// Assumed: the plus button opens "Add to your message" with a "Poll" button,
// and the poll sheet has "Question", fields named "Option" and "Send poll". A
// poll's choices are radio buttons, checkboxes or buttons named by their words.
// Reacting is a button whose name starts with "React".
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  anyBox,
  box,
  browserFor,
  closeBrowsers,
  liveChat,
  liveMember,
  log,
  openChat,
  said,
  send,
  shown,
} from "./messages-live-helpers";
import { makeReport, removeReports } from "./message-reports-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.use({ actionTimeout: 20_000 });
test.beforeEach(() => test.setTimeout(240_000));
test.afterEach(async () => {
  await closeBrowsers();
  await removeReports();
});

const OFF_LINE =
  "Sending messages is turned off for you. Talk to the executive board if you have questions.";
const WITHIN_A_MINUTE = { timeout: 60_000 };

async function sendPoll(page: Page, question: string, options: string[]) {
  await click(
    page.getByRole("button", {
      name: "Add photos, a file, an event or a poll",
      exact: true,
    }),
  );
  await click(
    page
      .getByRole("dialog", { name: "Add to your message" })
      .getByRole("button", { name: "Poll", exact: true }),
  );
  const sheet = page.getByRole("dialog", { name: "New poll" });
  await sheet.getByRole("textbox", { name: "Question" }).fill(question);
  const fields = sheet.getByRole("textbox", { name: /^Option/ });
  for (const [i, option] of options.entries()) {
    await fields.nth(i).fill(option);
  }
  await click(sheet.getByRole("button", { name: "Send poll", exact: true }));
  await expect(log(page).getByText(question)).toBeVisible();
}

/** Every control that would choose a poll's option or react to a message. */
const choosing = (page: Page, option: string): Locator =>
  log(page)
    .getByRole("radio", { name: new RegExp(option) })
    .or(log(page).getByRole("checkbox", { name: new RegExp(option) }))
    .or(log(page).getByRole("button", { name: new RegExp(option) }));
const reacting = (page: Page): Locator =>
  log(page).getByRole("button", { name: /^React/ });

/** None of these can be used: they're not there, or they're disabled. */
async function expectNoneUsable(controls: Locator, what: string) {
  await expect
    .poll(
      async () => {
        for (const control of await controls.all()) {
          if (await control.isEnabled()) return false;
        }
        return true;
      },
      { message: what },
    )
    .toBe(true);
}

test("Confirm turning off sending from a report replaces a member's open box with the designed line within a minute, keeps their messages and blocks reacting and voting, and turning it on brings the box back", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const [member, friend] = [await liveMember(), await liveMember()];
  const chat = await liveChat(member, friend);
  const tag = chat.id.slice(0, 8);
  const [earlier, reply, question] = [
    `Before anything happened ${tag}`,
    `Still reading ${tag}`,
    `Which pizza ${tag}?`,
  ];

  const mine = await browserFor(browser, testInfo, member);
  const theirs = await browserFor(browser, testInfo, friend);
  await openChat(mine.page, chat.id, friend.name);
  await openChat(theirs.page, chat.id, member.name);
  await send(mine.page, friend.name, earlier);
  await expect(said(theirs.page, earlier)).toBeVisible();
  await send(theirs.page, member.name, reply);
  await sendPoll(theirs.page, question, ["Cheese", "Mushroom"]);
  await expect(log(mine.page).getByText(question)).toBeVisible();
  await expect(box(mine.page, friend.name)).toBeVisible();
  await expect(shown(mine.page, OFF_LINE)).toHaveCount(0);

  // An officer turns it off from a report about this member.
  const report = await makeReport({
    reported: {
      id: member.id,
      firstName: "Pat",
      name: member.name,
    },
  });
  await signIn(context, SEEDED.exec);
  await page.goto(`/message-reports/${report.id}`);
  const main = page.getByRole("main");
  await click(main.getByRole("button", { name: "Turn off sending" }));
  await click(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Turn off sending", exact: true }),
  );
  await expect(main).toContainText("Sending is off for Pat");

  // The member's open chat, not reloaded.
  await expect(shown(mine.page, OFF_LINE)).toBeVisible(WITHIN_A_MINUTE);
  await expect(anyBox(mine.page)).toHaveCount(0);
  await expect(said(mine.page, earlier)).toBeVisible();
  await expect(said(mine.page, reply)).toBeVisible();
  await expect(log(mine.page).getByText(question)).toBeVisible();
  await expectNoneUsable(choosing(mine.page, "Cheese"), "choosing Cheese");
  await expectNoneUsable(choosing(mine.page, "Mushroom"), "choosing Mushroom");
  await expectNoneUsable(reacting(mine.page), "reacting to a message");
  await shot(mine.page, testInfo, "sending-off-open-chat");

  // They still read: what the friend writes now arrives.
  const later = `Written while it was off ${tag}`;
  await send(theirs.page, member.name, later);
  await expect(said(mine.page, later)).toBeVisible();

  // Turned back on, the box returns and they can send.
  await click(main.getByRole("button", { name: "Turn on sending" }));
  await click(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Turn on sending", exact: true }),
  );
  await expect(
    main.getByRole("button", { name: "Turn off sending" }),
  ).toBeVisible();
  await expect(box(mine.page, friend.name)).toBeVisible(WITHIN_A_MINUTE);
  await expect(shown(mine.page, OFF_LINE)).toHaveCount(0);
  const again = `Back again ${tag}`;
  await send(mine.page, friend.name, again);
  await expect(said(theirs.page, again)).toBeVisible();
});
