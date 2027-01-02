import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { taskAudiences, tasks } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { officer } from "./closing-helpers";
import { suggestedEvent } from "./details-panel-closing-helpers";
import { execMemberId } from "./events-helpers";
import { note, openNotifications, row } from "./notifications-helpers";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";
import { needsDatabase } from "./shell-helpers";
import { makeSuggester } from "./suggester-helpers";

// A notification that links to an ordinary event page opens that page in the
// details panel on tablet and desktop, with its main action (Sign up) in the
// panel's footer, and navigates to the page on phones. These rows count with
// the other rows that open in the panel. A gone event says so in the panel.

needsDatabase();

const DIALOG = (page: Page) => page.getByRole("dialog");
const clickRow = (page: Page, text: string) =>
  row(page, text).getByText(text).click();

async function eventWorld() {
  const t = tag();
  const recipient = await makeMember({ lastName: `Evented${t}`, signIn: true });
  const who = { email: recipient.email, memberId: recipient.id };
  const title = `Beach cleanup ${t}`;
  const eventId = await suggestedEvent(await execMemberId(), title);
  const [task] = await getDb()
    .insert(tasks)
    .values({
      title: `Read the bylaws ${t}`,
      termId: THIS_TERM,
      dueOn: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      how: "tick",
    })
    .returning({ id: tasks.id });
  await getDb()
    .insert(taskAudiences)
    .values({ taskId: task!.id, memberId: recipient.id });
  const text = { event: `Event row ${t}.`, task: `Task row ${t}.` };
  const ids = {
    event: await note(who, {
      text: text.event,
      href: `/events/${eventId}`,
      ago: 1 * 60_000,
    }),
    task: await note(who, {
      text: text.task,
      href: `/tasks/${task!.id}`,
      ago: 2 * 60_000,
    }),
  };
  return { t, recipient, who, title, eventId, taskId: task!.id, text, ids };
}

test.describe(
  "details panel from Notifications, events",
  { tag: "@desktop" },
  () => {
    test("Confirm an event notification opens the event's page in the panel with Sign up in the footer, Open full page to the event, and the position counted with the other panel rows", async ({
      context,
      page,
    }) => {
      const w = await eventWorld();
      await signIn(context, w.recipient.email);
      await openNotifications(page);
      await clickRow(page, w.text.event);

      await expect(page).toHaveURL(new RegExp(`notification=${w.ids.event}`));
      const panel = DIALOG(page);
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("heading", { name: w.title })).toBeVisible();
      await expect(
        panel.getByRole("link", { name: "Open full page" }),
      ).toHaveAttribute("href", `/events/${w.eventId}`);
      await expect(
        panel.getByRole("button", { name: "Sign up", exact: true }),
      ).toBeVisible();
      await expect(panel.getByText("1 of 2", { exact: true })).toBeVisible();

      await panel.getByRole("button", { name: "Next" }).click();
      await expect(page).toHaveURL(new RegExp(`notification=${w.ids.task}`));
      await expect(panel.getByText("2 of 2", { exact: true })).toBeVisible();
      await panel.getByRole("button", { name: "Previous" }).click();
      await expect(page).toHaveURL(new RegExp(`notification=${w.ids.event}`));
    });

    test("Confirm a suggested event's notification opens the suggestion in the panel with Approve and Decline… in the footer", async ({
      context,
      page,
    }) => {
      const t = tag();
      const suggester = await makeSuggester(`Suggest${t}`);
      const editor = await officer(`Approve${t}`, "edit-all-calendars");
      const title = `Movie night ${t}`;
      const id = await suggestedEvent(suggester.id, title);
      const text = `Suggested row ${t}.`;
      const noteId = await note(
        { email: editor.email, memberId: editor.id },
        { text, href: `/events/${id}`, ago: 30_000 },
      );
      await signIn(context, editor.email);
      await openNotifications(page);
      await clickRow(page, text);
      await expect(page).toHaveURL(new RegExp(`notification=${noteId}`));
      const panel = DIALOG(page);
      await expect(panel.getByRole("heading", { name: title })).toBeVisible();
      await expect(
        panel.getByRole("button", { name: "Approve", exact: true }),
      ).toBeVisible();
      await expect(
        panel.getByRole("button", { name: "Decline…" }),
      ).toBeVisible();
      await expect(
        panel.getByRole("link", { name: "Open full page" }),
      ).toHaveAttribute("href", `/events/${id}`);
    });

    test("Confirm an event that is gone says it is no longer available in the panel", async ({
      context,
      page,
    }) => {
      const t = tag();
      const recipient = await makeMember({
        lastName: `Gone${t}`,
        signIn: true,
      });
      const text = `Gone row ${t}.`;
      const gone = "00000000-0000-4000-8000-000000000000";
      const id = await note(
        { email: recipient.email, memberId: recipient.id },
        { text, href: `/events/${gone}`, ago: 30_000 },
      );
      await signIn(context, recipient.email);
      await openNotifications(page);
      await clickRow(page, text);
      await expect(page).toHaveURL(new RegExp(`notification=${id}`));
      await expect(
        DIALOG(page).getByText("This is no longer available"),
      ).toBeVisible();
    });
  },
);

test("Confirm on a phone an event notification opens the event's page with no panel", async ({
  context,
  page,
}) => {
  const w = await eventWorld();
  await signIn(context, w.recipient.email);
  await openNotifications(page);
  await clickRow(page, w.text.event);
  await expect(page).toHaveURL(
    (url) => url.pathname === `/events/${w.eventId}` && !url.search,
  );
  await expect(DIALOG(page)).toHaveCount(0);
});
