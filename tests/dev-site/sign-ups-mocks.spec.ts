import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { allow, signIn } from "./google";

// An event's whole way through Google with no outside account: HQ puts it on
// the chapter's calendar and invites a guest there, a member who signs up gets a
// copy in their own calendar, the guest answers, and a change reaches everyone.
// It makes events and connects a member's calendar, so it runs on a throwaway copy
// and never on the dev site itself.

const ADMIN = "riley.nguyen@example.test";
const OFFICER = "avery.lin@example.test";
/** Connecting a calendar is still only for the made-up chapter's Testers. */
const MEMBER = "sam.okafor@example.test";

const chapter = (page: Page) =>
  page.getByRole("region", { name: "The chapter's calendars" });

/** Looks at the mocks' page until it shows this: HQ's jobs run behind it. */
async function seeOnMocks(page: Page, look: () => Promise<void>) {
  await expect(async () => {
    await page.goto("/test/mocks");
    await look();
  }).toPass({ timeout: 60_000 });
}

test("Confirm an officer's event is on the chapter's calendar, a guest's No there shows in HQ, and moving the event moves the guest's and the member's copies", async ({
  page: officer,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const tag = randomUUID().slice(0, 8);
  const title = `Beach cleanup ${tag}`;
  const requirement = `Service ${tag}`;
  const guest = `guest-${tag}@example.test`;
  const [admins, members] = [
    await browser.newContext({ baseURL }),
    await browser.newContext({ baseURL }),
  ];
  try {
    const admin = await admins.newPage();
    await signIn(admin, ADMIN);

    // The officer makes the event. Its calendar is its requirement's.
    await signIn(officer, OFFICER);
    await officer.goto("/requirements/new");
    await officer.getByLabel("Name", { exact: true }).fill(requirement);
    await officer.getByRole("button", { name: "Create requirement" }).click();
    await expect(officer).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
    await officer.goto("/events/new");
    await officer.getByLabel("Title").fill(title);
    const credit = officer.getByRole("group", {
      name: "Credit for attending",
      exact: true,
    });
    const choice = credit.getByLabel("Requirement");
    if ((await choice.evaluate((el) => el.tagName)) === "SELECT")
      await choice.selectOption({ label: requirement });
    else {
      await choice.click();
      await officer.getByRole("option", { name: requirement }).click();
    }
    await credit.getByLabel("Credit", { exact: true }).fill("2h");
    // Within the two weeks whose guests' answers the daily job reads, by the
    // runner's date or the chapter's, which is a day behind it in the evening.
    const soon = new Date();
    soon.setDate(soon.getDate() + 7);
    const month = soon.toLocaleString("en-US", { month: "short" });
    const day = officer.getByRole("button", {
      name: new RegExp(`^\\w{3}, ${month} ${soon.getDate()}$`),
    });
    const pick = async (field: string) => {
      await officer.getByLabel(field).click();
      const next = officer.getByRole("button", { name: "Next month" });
      await expect(next).toBeVisible();
      if (!(await day.isVisible())) await next.click();
      await day.click();
      await expect(next).toBeHidden();
    };
    await pick("Start date");
    // A new event's sign-ups lock at the next full hour, whatever day it's on,
    // which can pass before the member signs up. Lock them on the event's day.
    await pick("Sign-ups lock date");
    await officer.getByRole("button", { name: "Create event" }).click();
    await expect(officer).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    const eventPage = officer.url();

    // The mock's calendar has it.
    const onCalendar = chapter(admin)
      .getByRole("listitem", { name: requirement, exact: true })
      .getByRole("listitem", { name: title, exact: true });
    await seeOnMocks(admin, () =>
      expect(onCalendar).toBeVisible({ timeout: 2_000 }),
    );

    // The officer invites a guest, whom Google emails.
    await officer
      .getByRole("button", { name: "More actions" })
      .filter({ visible: true })
      .first()
      .click();
    await officer.getByRole("menuitem", { name: "Add guests" }).click();
    const dialog = officer.getByRole("dialog", { name: "Add guests" });
    await dialog.getByLabel("Email addresses").fill(guest);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await dialog.getByRole("button", { name: "Add 1 guest" }).click();
    await expect(dialog).toBeHidden();
    const emails = chapter(admin)
      .getByRole("list", { name: "Who Google emailed" })
      .getByRole("listitem")
      .filter({ hasText: guest });
    await seeOnMocks(admin, () =>
      expect(emails.filter({ hasText: `invited to ${title}` })).toHaveCount(1, {
        timeout: 2_000,
      }),
    );

    // The member's phone has push on.
    const pushes = admin.getByRole("region", { name: "Push", exact: true });
    await admin.goto("/test/mocks");
    await pushes.getByLabel("Member's email").fill(MEMBER);
    await pushes.getByRole("button", { name: "Turn push on for them" }).click();
    await expect(
      pushes.getByRole("list", { name: "Devices" }).getByRole("listitem"),
    ).not.toHaveCount(0);

    // The member signs up, and a copy goes to their own calendar.
    const member = await members.newPage();
    await signIn(member, MEMBER);
    await member.goto("/settings/google-calendar");
    await member
      .getByRole("button", { name: /^(Connect Google Calendar|Reconnect)$/ })
      .click();
    await allow(member, MEMBER);
    await expect(
      member.getByRole("switch", {
        name: "Add events I sign up for to Google Calendar",
      }),
    ).toBeChecked();
    await member.goto(eventPage);
    await member
      .getByRole("button", { name: "Sign up", exact: true })
      .filter({ visible: true })
      .click();
    const copy = admin
      .getByRole("region", { name: "Members' own calendars" })
      .getByRole("listitem")
      .filter({ hasText: title });
    await seeOnMocks(admin, () =>
      expect(copy).toContainText(`of ${MEMBER}`, { timeout: 2_000 }),
    );

    // The guest says No in Google, and HQ shows it. An event's page asks Google
    // again only ten minutes after it last did, so the daily job reads it here.
    await onCalendar
      .getByRole("button", { name: `Answer No as ${guest}` })
      .click();
    const answer = onCalendar.getByRole("group", { name: guest });
    await expect(answer).toContainText(`${guest}: No`);
    await admin.getByRole("button", { name: "Run the daily job now" }).click();
    await expect(async () => {
      await officer.goto(eventPage);
      await expect(
        officer
          .getByRole("main")
          .getByRole("listitem")
          .filter({ hasText: guest }),
      ).toContainText("Not going", { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });

    // The officer moves the event. Everyone's copy is at the new time.
    const timeIn = (text: string | null) =>
      /\d{4}-\d\d-\d\d \d\d:\d\d/.exec(text ?? "")?.[0];
    const before = timeIn(await onCalendar.textContent());
    expect(before).toBeDefined();
    expect(timeIn(await copy.textContent())).toBe(before);
    await officer.goto(`${eventPage}/edit`);
    const start = officer.getByLabel("Start time");
    await start.fill("9:15 AM");
    await start.press("Tab");
    await officer.getByRole("button", { name: "Save changes" }).click();
    await expect(officer).toHaveURL(eventPage);
    await seeOnMocks(admin, async () => {
      const after = timeIn(await onCalendar.textContent({ timeout: 2_000 }));
      expect(after).toBeDefined();
      expect(after).not.toBe(before);
      expect(timeIn(await copy.textContent({ timeout: 2_000 }))).toBe(after);
      await expect(
        emails.filter({ hasText: `told of a change to ${title}` }),
      ).toHaveCount(1, { timeout: 2_000 });
    });
    // Their phone shows the change, with the way to the event.
    const push = pushes
      .getByRole("list", { name: "Pushes HQ sent" })
      .getByRole("listitem")
      .filter({ hasText: title });
    await seeOnMocks(admin, () =>
      expect(push.first()).toContainText("shown", { timeout: 2_000 }),
    );
    const address = await push.first().getByRole("link").getAttribute("href");
    await member.goto(address!);
    await expect(member).toHaveURL(eventPage);
    // Their answer is still theirs.
    await expect(answer).toContainText(`${guest}: No`);
  } finally {
    await admins.close();
    await members.close();
  }
});
