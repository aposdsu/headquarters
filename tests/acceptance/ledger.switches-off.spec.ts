import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server, port 3101) the Money page,
// and so the Ledger tab on it, answers not found even for the Treasurer, and no
// menu entry or link points to it. The ledger's own switch being off while
// dues is on, and the actions refusing, are in ledger.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Money page and its Ledger tab answer not found while the switches are off, even for the Treasurer", async ({
  context,
}) => {
  await signIn(context, SEEDED.treasurer);
  for (const path of ["/money", "/money?tab=ledger"]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test("Confirm no menu entry or link points to the ledger while the switches are off", async ({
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
      as.map((a) => {
        const u = new URL((a as HTMLAnchorElement).href);
        return u.pathname + u.search;
      }),
    );
  for (const href of hrefs)
    expect(href, `a link points to ${href}`).not.toMatch(
      /^\/money(\/|\?|$)|tab=ledger/,
    );
  await expect(page.getByRole("link", { name: "Ledger" })).toHaveCount(0);
});
