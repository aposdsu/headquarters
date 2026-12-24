// An event's chat in the browser: the switch in the event's form, joining from
// the event's page, and leaving. Who's in a chat and when is in
// event-chats.test.ts.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createEvent, signUpForEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { chats } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { execMemberId } from "./events-helpers";
import {
  browserFor,
  closeBrowsers,
  liveMember,
  tellChat,
} from "./messages-live-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.afterEach(closeBrowsers);

const SWITCH = "Make a chat for this event";
const tag = () => randomUUID().slice(0, 6);

async function makeRequirement() {
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Service ${tag()}`, kind: "hours" },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

async function makeEvent(chat?: "one") {
  const requirementId = await makeRequirement();
  const made = await createEvent(
    getDb(),
    { memberId: await execMemberId() },
    {
      title: `Beach cleanup ${tag()}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      attendCredit: [{ requirementId, credit: "1h" }],
      chat,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

const chatsOf = (eventId: string) =>
  getDb().select().from(chats).where(eq(chats.eventId, eventId));

const chatControl = (page: Page, name: "Join chat" | "Open chat") =>
  page
    .getByRole("button", { name, exact: true })
    .or(page.getByRole("link", { name, exact: true }))
    .filter({ visible: true });

test.describe("with Messages on", () => {
  test.skip(!switchOn("messages"), "There's no chat with Messages off.");

  test("Confirm the event form's chat switch starts off, and a repeating event chooses one chat or one for each date", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    // New event is offered to someone who can edit a calendar.
    await makeRequirement();
    await page.goto("/events/new");
    const chat = page.getByRole("switch", { name: SWITCH });
    await expect(chat).not.toBeChecked();
    await expect(
      page.getByText(
        "People who sign up can join it, and leave it, whenever they like. Cancelling their sign-up takes them out.",
      ),
    ).toBeVisible();
    const one = page.getByRole("radio", { name: "One chat for all the dates" });
    const each = page.getByRole("radio", { name: "A chat for each date" });
    await click(chat);
    await expect(chat).toBeChecked();
    await expect(one).toHaveCount(0);

    await click(page.getByLabel("Repeat", { exact: true }));
    await click(page.getByRole("option", { name: /^Every week on \w+day$/ }));
    await expect(one).toBeChecked();
    await expect(each).not.toBeChecked();
    await checkAccessibility(page);
    await shot(page, testInfo, "event-form-chat");
  });

  test("Confirm saving the event with the switch on makes its chat", async ({
    context,
    page,
  }) => {
    const id = await makeEvent();
    await signIn(context, SEEDED.exec);
    await page.goto(`/events/${id}/edit`);
    await click(page.getByRole("switch", { name: SWITCH }));
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
    expect(await chatsOf(id)).toHaveLength(1);
  });

  test("Confirm the event's page offers Join chat only after signing up, then Open chat", async ({
    context,
    page,
  }, testInfo) => {
    const id = await makeEvent("one");
    const [chat] = await chatsOf(id);
    await signIn(context, SEEDED.plain);
    await page.goto(`/events/${id}`);
    const signUp = page
      .getByRole("button", { name: "Sign up", exact: true })
      .filter({ visible: true });
    await expect(signUp).toBeVisible();
    await expect(chatControl(page, "Join chat")).toHaveCount(0);
    await click(signUp);
    await expect(chatControl(page, "Join chat")).toBeVisible();
    await checkAccessibility(page);
    await shot(page, testInfo, "event-join-chat");
    await click(chatControl(page, "Join chat"));
    await expect(
      page.getByRole("link", { name: "Open chat", exact: true }),
    ).toHaveAttribute("href", `/messages/${chat!.id}`);
    await checkAccessibility(page);
    await shot(page, testInfo, "event-open-chat");
  });

  test("Confirm leaving an event's chat says they stay signed up, and they can join again", async ({
    browser,
  }, testInfo) => {
    test.skip(
      process.env.E2E_MESSAGES !== "1",
      "A real chat needs the messages service.",
    );
    const member = await liveMember();
    const id = await makeEvent("one");
    const [chat] = await chatsOf(id);
    const signedUp = await signUpForEvent(
      getDb(),
      { memberId: member.id },
      { id },
    );
    expect(signedUp.ok, JSON.stringify(signedUp)).toBe(true);
    const { page } = await browserFor(browser, testInfo, member);
    await page.goto(`/events/${id}`);
    await click(chatControl(page, "Join chat"));
    await expect(chatControl(page, "Open chat")).toBeVisible();
    await tellChat(chat!.id);

    await page.goto(`/messages/${chat!.id}`);
    await click(page.getByRole("button", { name: /about this chat/ }));
    const about = page.getByRole("region", {
      name: "About this chat",
      exact: true,
    });
    await expect(about.getByRole("link", { name: "View event" })).toBeVisible();
    await expect(
      about.getByRole("button", { name: /^Add people/ }),
    ).toHaveCount(0);
    const settings = about.getByRole("tab", { name: "Settings", exact: true });
    if (await settings.count()) await click(settings);
    await click(about.getByRole("button", { name: /^Leave/ }));
    const ask = page.getByRole("dialog");
    await expect(ask).toContainText("You stay signed up for the event.");
    await checkAccessibility(page);
    await click(ask.getByRole("button", { name: /^Leave/ }));
    await expect(ask).toHaveCount(0);

    await page.goto(`/events/${id}`);
    await expect(chatControl(page, "Join chat")).toBeVisible();
    await expect(
      page
        .getByRole("button", { name: "Cancel sign-up" })
        .filter({ visible: true }),
    ).toBeVisible();
  });
});

test("Confirm nothing about an event's chat shows while Messages is off", async ({
  context,
  page,
}) => {
  test.skip(
    switchOn("messages"),
    "Only a run with Messages off and events on can show this.",
  );
  const id = await makeEvent("one");
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${id}/edit`);
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await expect(page.getByRole("switch", { name: SWITCH })).toHaveCount(0);
  await page.goto(`/events/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(chatControl(page, "Join chat")).toHaveCount(0);
  await expect(chatControl(page, "Open chat")).toHaveCount(0);
});
