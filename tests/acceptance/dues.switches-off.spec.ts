import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server, port 3101) the Money pages and
// What I owe answer not found, even for the Treasurer, and no menu entry or
// link points to them. The actions refusing is in dues.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the Money pages and What I owe answer not found while the dues switch is off, even for the Treasurer", async ({
  context,
}) => {
  await signIn(context, SEEDED.treasurer);
  for (const path of [
    "/money",
    `/money/members/${ID}`,
    "/money/dues/fall-2026",
    "/money/late-fees",
    "/owe",
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test("Confirm no menu entry or link points to the Money pages or What I owe", async ({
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
    expect(href, `a link points to ${href}`).not.toMatch(
      /^\/(money|owe)(\/|$)/,
    );
  await expect(
    page.getByRole("link", { name: "Money", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "What I owe" })).toHaveCount(0);
});
