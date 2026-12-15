import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { FEATURES } from "../../server/features/list.ts";
import { test, expect } from "../support/test";
import {
  SEEDED,
  link,
  needsDatabase,
  openMenu,
  expectMenuOrder,
} from "./37-shell-helpers";

// Ticket 37: with every feature switch off (second server, port 3101) the menu
// has no link into a switched-off feature's pages. Today's only switch has no
// pages yet, so this also proves the menu itself still shows; it starts
// checking real links as features gain pages in FEATURES.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the menu has no link to a switched-off feature", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [link("Home")]);
  const hrefs = await menu
    .getByRole("link")
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  const switchedOff = FEATURES.flatMap((f) => [...f.paths]);
  for (const href of hrefs) {
    for (const path of switchedOff) {
      // Whole segments, as the app's gate matches them: /membership isn't under /members.
      const under = href === path || href.startsWith(`${path}/`);
      expect(under, `${href} is not under ${path}`).toBe(false);
    }
  }
});
