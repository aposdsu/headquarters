import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { needsDatabase, openMenu } from "./37-shell-helpers";
import { openSearch } from "./186-search-helpers";
import { makeMember, note, readStates } from "./130-helpers";

// Ticket 130, criterion 16: with the `notifications` switch off (second
// server, port 3101) HQ answers not found or refuses, and no menu entry, bell
// or link points to the feature. The actions answering not-found is in
// 130-notifications.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the notifications page and its open link answer not found while the switch is off, and the open link marks nothing read", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  const id = await note(m, { text: "Should stay unread." });
  await signIn(context, m.email);

  const list = await page.goto("/notifications");
  expect(list?.status()).toBe(404);
  const opened = await page.goto(`/notifications/open/${id}`);
  expect(opened?.status()).toBe(404);
  expect((await readStates([id]))[id]).toBe(false);
});

test("Confirm the notifications list refuses while the switch is off", async ({
  context,
}) => {
  const m = await makeMember();
  await note(m, { text: "Should not be listed." });
  await signIn(context, m.email);
  const response = await context.request.get("/api/notifications");
  expect([401, 403, 404]).toContain(response.status());
  expect(await response.text()).not.toContain("Should not be listed.");
});

test("Confirm there is no bell in the shell, and neither the menu nor search points to the notifications page, while the switch is off", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await note(m, { text: "Should not be counted." });
  await signIn(context, m.email);
  await page.goto("/");

  await expect(page.getByRole("link", { name: /^Notifications/ })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: /^Notifications/ }),
  ).toHaveCount(0);

  const menu = await openMenu(page);
  const hrefs = await menu
    .getByRole("link")
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs)
    expect(
      href.startsWith("/notifications"),
      `${href} is not under /notifications`,
    ).toBe(false);

  // Close the drawer on a phone before opening search.
  await page.keyboard.press("Escape");
  const field = await openSearch(page);
  await field.fill("Notifications");
  await expect(
    page.getByRole("option", { name: /^Notifications/ }),
  ).toHaveCount(0);
});
