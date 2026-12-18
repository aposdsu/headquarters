import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";
import { makeAudienceEvent } from "./events-helpers";

// With every feature switch off (second server) the waiting list's setting row
// is gone and nothing on the event page points to a waiting list. The actions
// refusing is in waiting-list.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Ask me first setting is not offered while the waiting-list switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const response = await page.goto("/settings/chapter/events");
  if (response && response.status() === 404) return;
  await expect(
    page.getByRole("checkbox", { name: /Members can choose .Ask me first./ }),
  ).toHaveCount(0);
});

test("Confirm no waiting list link, button or word appears on the event page or the events list", async ({
  context,
  page,
}) => {
  const id = await makeAudienceEvent({ title: `Off waiting ${Date.now()}` });
  await signIn(context, SEEDED.exec);
  for (const path of ["/events", `/events/${id}`]) {
    await page.goto(path);
    await expect(page.getByText(/waiting list/i)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /waiting list/i }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: /waiting list/i })).toHaveCount(
      0,
    );
  }
});
