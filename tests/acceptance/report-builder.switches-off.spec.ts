import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server) the report builder's pages
// answer not found and nothing links to them. Its actions refusing with only
// its own switch off is in report-builder.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the report builder's addresses answer not found and nothing links to them while it is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/reports/custom",
    "/reports/new",
    "/reports/00000000-0000-4000-8000-000000000000",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  await page.goto("/");
  const menu = await openMenu(page);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs) expect(href).not.toMatch(/^\/reports(\/|$)/);
});
