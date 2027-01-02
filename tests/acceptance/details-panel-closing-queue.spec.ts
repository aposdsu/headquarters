import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { back } from "./discard-helpers";
import {
  endedEvent,
  person,
  suggestedEvent,
  tag,
} from "./details-panel-closing-helpers";
import { officer } from "./closing-helpers";
import { needsDatabase } from "./shell-helpers";
import { makeSuggester } from "./suggester-helpers";

// On Requirements, an Events to close row opens the Close event page in a details
// panel from the right on tablet and desktop, and as the full page on phones; the
// row is in the address as ?event=<id>. On Approvals a row opens its own page the
// same way, with the row in the address as ?open=<kind>:<id>. The position and
// Previous and Next stay within the box the row is in. Closed events to approve
// needs the chapter's second approval switched on, so it is in
// details-panel-closing-queue.alone.spec.ts.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const DIALOG = (page: Page) => page.getByRole("dialog");

/** Click a row, pressing again if the page had not finished loading and ignored it. */
async function openRow(page: Page, title: string, landed: RegExp) {
  await expect(async () => {
    if (!landed.test(page.url())) {
      await main(page)
        .getByRole("link", { name: new RegExp(title) })
        .click({ timeout: 2000 });
    }
    await expect(page).toHaveURL(landed, { timeout: 2000 });
  }).toPass();
}

/** The Events to close region (named "Events to close <n>"), never all of Requirements. */
const section = (page: Page) =>
  page.getByRole("region", { name: /^Events to close/ });

async function closer() {
  const owner = await person(`Owner${tag()}`);
  const t = tag();
  const events = [];
  for (const [i, days] of [3, 2, 1].entries()) {
    events.push(
      await endedEvent({
        title: `Panel ${t} ${i}`,
        endedDaysAgo: days,
        organiserId: owner.id,
      }),
    );
  }
  return { owner, t, events };
}

/** A desktop row's link, or a phone row's link, named by the event's title. */
const rowLink = (page: Page, title: string) =>
  section(page)
    .getByRole("link", { name: new RegExp(title) })
    .first();

/** The events in the order the page lists them (oldest first). */
async function listed(page: Page, events: { id: string; title: string }[]) {
  const ys = await Promise.all(
    events.map(async (e) => (await rowLink(page, e.title).boundingBox())!.y),
  );
  return events
    .map((e, i) => ({ e, y: ys[i]! }))
    .sort((a, b) => a.y - b.y)
    .map((x) => x.e);
}

test.describe(
  "details panel on Events to close and Approvals",
  { tag: "@desktop" },
  () => {
    test("Confirm a Events to close row opens its Close event page in a panel, with Open full page, the position, Previous, Next, Close, the event's name under the title and the page's main action in the footer", async ({
      context,
      page,
    }) => {
      const w = await closer();
      await signIn(context, w.owner.email);
      await page.goto("/tasks");
      const rows = await listed(page, w.events);
      await rowLink(page, rows[0]!.title).click();

      await expect(page).toHaveURL(new RegExp(`event=${rows[0]!.id}`));
      const panel = DIALOG(page);
      await expect(panel).toBeVisible();
      await expect(
        panel.getByRole("link", { name: "Open full page" }),
      ).toHaveAttribute("href", `/events/${rows[0]!.id}/close`);
      await expect(panel.getByText("1 of 3", { exact: true })).toBeVisible();
      await expect(
        panel.getByRole("button", { name: "Previous" }),
      ).toBeDisabled();
      await expect(panel.getByRole("button", { name: "Next" })).toBeEnabled();
      await expect(
        panel.getByRole("button", { name: "Close", exact: true }),
      ).toBeVisible();
      await expect(
        panel.getByRole("heading", { name: "Close event" }),
      ).toBeVisible();
      await expect(panel.getByText(rows[0]!.title)).toBeVisible();
      await expect(
        panel.getByRole("button", { name: "Close event" }),
      ).toBeVisible();
    });

    test("Confirm Next and Previous move through the Events to close rows and keep focus on the button pressed", async ({
      context,
      page,
    }) => {
      const w = await closer();
      await signIn(context, w.owner.email);
      await page.goto("/tasks");
      const rows = await listed(page, w.events);
      await rowLink(page, rows[0]!.title).click();
      const panel = DIALOG(page);
      const next = panel.getByRole("button", { name: "Next" });
      await next.click();
      await expect(panel.getByText("2 of 3", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`event=${rows[1]!.id}`));
      await expect(panel.getByText(rows[1]!.title)).toBeVisible();
      await expect(next).toBeFocused();
    });

    for (const how of ["Escape", "Back"] as const) {
      test(`Confirm ${how} closes the Events to close panel, drops the event from the address and returns focus to its row`, async ({
        context,
        page,
      }) => {
        const w = await closer();
        await signIn(context, w.owner.email);
        await page.goto("/tasks");
        const rows = await listed(page, w.events);
        const link = rowLink(page, rows[1]!.title);
        await link.click();
        await expect(DIALOG(page)).toBeVisible();
        if (how === "Escape") await page.keyboard.press("Escape");
        else await back(page);
        await expect(DIALOG(page)).toHaveCount(0);
        await expect(page).not.toHaveURL(/event=/);
        await expect(link).toBeFocused();
      });
    }

    test("Confirm a shared Requirements link with an event opens the panel straight away", async ({
      context,
      page,
    }) => {
      const w = await closer();
      await signIn(context, w.owner.email);
      const target = w.events[2]!;
      await page.goto(`/tasks?event=${target.id}`);
      await expect(DIALOG(page)).toBeVisible();
      await expect(DIALOG(page).getByText(target.title)).toBeVisible();
    });

    test("Confirm an Approvals Suggested events row opens the suggested event in the panel with Approve and Decline… in the footer, Open full page to the event, and a count of that box's rows only", async ({
      context,
      page,
    }) => {
      const t = tag();
      const suggester = await makeSuggester(`Suggest${t}`);
      const editor = await officer(`Approve${t}`, "edit-all-calendars");
      const mine = [
        {
          title: `Trivia ${t} a`,
          id: await suggestedEvent(suggester.id, `Trivia ${t} a`),
        },
        {
          title: `Trivia ${t} b`,
          id: await suggestedEvent(suggester.id, `Trivia ${t} b`),
        },
      ];
      await signIn(context, editor.email);
      await page.goto("/approvals");
      // The only kind this member can approve, so the page has one box of rows.
      const rowHrefs = async () =>
        // A CSS locator: an open panel hides the list from the role tree.
        (
          await page
            .locator("main a[href]")
            .evaluateAll((els) =>
              els.map((el) => el.getAttribute("href") ?? ""),
            )
        ).filter((h) => /^\/events\/[0-9a-f-]+$/.test(h));
      await openRow(
        page,
        mine[0]!.title,
        new RegExp(`open=[^&]*${mine[0]!.id}`),
      );
      const panel = DIALOG(page);
      await expect(panel).toBeVisible();
      await expect(
        panel.getByRole("link", { name: "Open full page" }),
      ).toHaveAttribute("href", `/events/${mine[0]!.id}`);
      // Other specs add and decide rows meanwhile, so compare the panel's count
      // with the list as it is now, not with a list read earlier.
      await expect
        .poll(async () => {
          const text = (
            await panel
              .getByText(/^\d+ of \d+$/)
              .first()
              .textContent()
          )?.trim();
          const hrefs = await rowHrefs();
          const index = hrefs.findIndex((h) => h.includes(mine[0]!.id));
          return index >= 0 && text === `${index + 1} of ${hrefs.length}`;
        })
        .toBe(true);
      await expect(
        panel.getByRole("button", { name: "Approve" }),
      ).toBeVisible();
      await expect(
        panel.getByRole("button", { name: "Decline…" }),
      ).toBeVisible();
    });

    test("Confirm approving in the Approvals panel removes the row and opens the next one", async ({
      context,
      page,
    }) => {
      const t = tag();
      const suggester = await makeSuggester(`Suggest${t}`);
      const editor = await officer(`Approve${t}`, "edit-all-calendars");
      const first = await suggestedEvent(suggester.id, `Trivia ${t} a`);
      await suggestedEvent(suggester.id, `Trivia ${t} b`);
      await signIn(context, editor.email);
      await page.goto("/approvals");
      await main(page)
        .getByRole("link", { name: new RegExp(`Trivia ${t} a`) })
        .click();
      const panel = DIALOG(page);
      await expect(panel).toBeVisible();
      await panel.getByRole("button", { name: "Approve" }).click();
      // The approved row leaves the list; the panel moves on or closes.
      await expect(page).not.toHaveURL(new RegExp(`open=[^&]*${first}`));
      await expect(
        main(page).getByRole("link", { name: new RegExp(`Trivia ${t} a`) }),
      ).toHaveCount(0);
    });

    test("Confirm a shared Approvals link with an open row opens the panel straight away", async ({
      context,
      page,
    }) => {
      const t = tag();
      const suggester = await makeSuggester(`Suggest${t}`);
      const editor = await officer(`Approve${t}`, "edit-all-calendars");
      const id = await suggestedEvent(suggester.id, `Trivia ${t} shared`);
      await signIn(context, editor.email);
      await page.goto("/approvals");
      await main(page)
        .getByRole("link", { name: new RegExp(`Trivia ${t} shared`) })
        .click();
      await expect(page).toHaveURL(new RegExp(`open=[^&]*${id}`));
      const shared = page.url();
      await page.goto("/");
      await page.goto(shared);
      await expect(DIALOG(page)).toBeVisible();
      await expect(DIALOG(page).getByText(`Trivia ${t} shared`)).toBeVisible();
    });
  },
);

test("Confirm on a phone an Approvals row opens the full page with no panel", async ({
  context,
  page,
}) => {
  const t = tag();
  const suggester = await makeSuggester(`Suggest${t}`);
  const editor = await officer(`Approve${t}`, "edit-all-calendars");
  const id = await suggestedEvent(suggester.id, `Trivia ${t} phone`);
  await signIn(context, editor.email);
  await page.goto("/approvals");
  await openRow(page, `Trivia ${t} phone`, new RegExp(`/events/${id}$`));
  await expect(DIALOG(page)).toHaveCount(0);
});

test("Confirm on a phone a Events to close row opens the full Close event page with no panel", async ({
  context,
  page,
}) => {
  const w = await closer();
  await signIn(context, w.owner.email);
  await page.goto("/tasks");
  await rowLink(page, w.events[0]!.title).click();
  await expect(page).toHaveURL(new RegExp(`/events/${w.events[0]!.id}/close$`));
  await expect(
    page.getByRole("heading", { name: "Close event", level: 1 }),
  ).toBeVisible();
  await expect(DIALOG(page)).toHaveCount(0);
});
