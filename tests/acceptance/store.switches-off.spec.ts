import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server, port 3101) the store pages
// answer not found, even for the Treasurer, and no menu entry or link points to
// them. The actions refusing is in store.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the store pages answer not found while the store switch is off, even for the Treasurer and for a member", async ({
  context,
}) => {
  for (const email of [SEEDED.treasurer, SEEDED.plain]) {
    await signIn(context, email);
    for (const path of ["/store", `/store/${ID}`, `/store/orders/${ID}`]) {
      const response = await context.request.get(path);
      expect(response.status(), `${email} ${path}`).toBe(404);
    }
    await context.clearCookies();
  }
});

test("Confirm no menu entry or link points to the store", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.treasurer);
  await page.goto("/");
  const menu = await openMenu(page);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs)
    expect(href, `a link points to ${href}`).not.toMatch(/^\/store(\/|$)/);
  await expect(
    page.getByRole("link", { name: "Store", exact: true }),
  ).toHaveCount(0);
});
