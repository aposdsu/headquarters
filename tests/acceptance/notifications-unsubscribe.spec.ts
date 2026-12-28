import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import { DAY, makeMember, type Member } from "./notifications-helpers";

// The page an email's "Turn off these emails" opens (/unsubscribe/<token>) and
// the one-click address its List-Unsubscribe header names
// (/unsubscribe/<token>/one-click). Both work signed out. Each test makes its
// own member; "task-due" (A task is coming due or is overdue) starts with
// email on.

needsDatabase();

async function token(member: Member, issuedAt?: Date) {
  const { unsubscribeToken } =
    await import("../../server/notifications/unsubscribe.ts");
  return unsubscribeToken(member.memberId, "task-due", issuedAt);
}

async function choice(member: Member) {
  const { loadChoices } =
    await import("../../server/notifications/preferences.ts");
  return (await loadChoices(getDb(), member.memberId))["task-due"];
}

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
const settingsLink = (page: Page) =>
  page.getByRole("link", { name: "Notification settings" });

test("Confirm using an email's unsubscribe link signed out turns that kind of email off, and Undo turns it back on", async ({
  page,
}, info) => {
  const m = await makeMember();
  await page.goto(`/unsubscribe/${await token(m)}`);

  await expect(heading(page, "Emails turned off")).toBeVisible();
  await expect(
    page.getByText(
      /You won.t get emails about tasks coming due or overdue anymore\. You.ll still see them in HQ\./,
    ),
  ).toBeVisible();
  await expect(settingsLink(page)).toHaveAttribute(
    "href",
    "/settings/notifications",
  );
  expect(await choice(m)).toEqual({ push: true, email: false });
  await shot(page, info, "emails-turned-off");

  await click(page.getByRole("button", { name: "Undo" }));
  await expect(heading(page, "Emails turned back on")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(settingsLink(page)).toBeVisible();
  expect(await choice(m)).toEqual({ push: true, email: true });
  await shot(page, info, "emails-turned-back-on");
});

test("Confirm the unsubscribe page has no app shell for a signed-in member, and its Notification settings shows the kind's email off", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto(`/unsubscribe/${await token(m)}`);
  await expect(heading(page, "Emails turned off")).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open menu" })).toHaveCount(0);

  await click(settingsLink(page));
  await expect(
    page.getByRole("checkbox", {
      name: "A task is coming due or is overdue, Email",
    }),
  ).not.toBeChecked();
});

test("Confirm a changed or year-old unsubscribe link says it doesn't work anymore and changes nothing", async ({
  page,
}, info) => {
  const m = await makeMember();
  const real = await token(m);
  const at = real.length - 10;
  const changed =
    real.slice(0, at) + (real[at] === "A" ? "B" : "A") + real.slice(at + 1);
  const old = await token(m, new Date(Date.now() - 400 * DAY));

  for (const link of [changed, old]) {
    await page.goto(`/unsubscribe/${link}`);
    await expect(heading(page, "This link doesn't work anymore")).toBeVisible();
    await expect(
      page.getByText("Turn emails on or off in your notification settings."),
    ).toBeVisible();
    await expect(settingsLink(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  }
  await shot(page, info, "unsubscribe-link-no-longer-works");
  expect((await choice(m)).email).toBe(true);
});

test("Confirm fetching an unsubscribe address without running the page, as a mail scanner does, changes nothing", async ({
  request,
}) => {
  const m = await makeMember();
  const link = `/unsubscribe/${await token(m)}`;
  const page = await request.get(link);
  expect(page.status()).toBe(200);
  await request.get(`${link}/one-click`);
  expect((await choice(m)).email).toBe(true);
});

test("Confirm a mail app's one-click unsubscribe turns that kind of email off with no sign-in and no page", async ({
  request,
}) => {
  const m = await makeMember();
  const form = { "List-Unsubscribe": "One-Click" };

  const bad = await request.post("/unsubscribe/not-a-link/one-click", { form });
  expect(bad.status()).toBeLessThan(500);
  expect((await choice(m)).email).toBe(true);

  const done = await request.post(`/unsubscribe/${await token(m)}/one-click`, {
    form,
    maxRedirects: 0,
  });
  expect(done.ok()).toBe(true);
  expect(await choice(m)).toEqual({ push: true, email: false });
});
