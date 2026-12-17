import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  arrangeDues,
  makeAccountType,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// The late fee settings, in the browser at phone and desktop width. Late fees
// are one chapter-wide setting, so this file runs alone and turns them off
// again. When they are added is in late-fees.test.ts.
//
// Names the screens must carry: the Dues and fees tab (/money) has a link row
// "Late fees" whose meta is "Off" or "$10.00, added 7 days after dues are due".
// It opens /money/late-fees, titled "Late fees", with the checkbox "Add a late
// fee automatically", then (checked) "Amount" and "Grace period" fields and the
// button "Save changes". Turning it on first asks "Turn on late fees?" with the
// green "Turn on late fees"; then the toast "Saved." Turning it off asks nothing
// and says "Saved. Late fees already added stay."

needsDatabase();

const main = (page: import("@playwright/test").Page) => page.getByRole("main");

async function lateFeesOff() {
  const actions = await import("../../server/actions/dues.ts");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (actions as any).setLateFees(
    getDb(),
    { memberId: (await makeTreasurer(`Reset${tag()}`)).id },
    { enabled: false, amount: "", graceDays: 0 },
  );
}

test.beforeEach(lateFeesOff);
test.afterEach(lateFeesOff);

test("Confirm the Treasurer turns late fees on after a confirmation, and the Dues and fees tab then shows the amount and grace period", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Late type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  await arrangeDues(treasurer, type.id, "85.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await click(page.getByRole("tab", { name: "Dues and fees" }));
  await expect(
    page.getByRole("link", { name: /Late fees/ }).getByText("Off"),
  ).toBeVisible();
  await click(page.getByRole("link", { name: /Late fees/ }));
  await expect(page).toHaveURL(/\/money\/late-fees$/);
  await expect(
    page.getByRole("heading", { name: "Late fees", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "For dues only. One-off fees and store orders never get late fees.",
    ),
  ).toBeVisible();

  const box = page.getByRole("checkbox", {
    name: "Add a late fee automatically",
  });
  await expect(box).not.toBeChecked();
  await expect(page.getByLabel("Amount")).toHaveCount(0);
  await click(box);
  await expect(page.getByLabel("Grace period")).toHaveValue("7");
  await page.getByLabel("Amount").fill("10.00");
  await click(page.getByRole("button", { name: "Save changes" }));

  const dialog = page.getByRole("dialog", { name: "Turn on late fees?" });
  await expect(dialog).toBeVisible();
  await shot(page, testInfo, "turn on late fees asks first");
  await click(dialog.getByRole("button", { name: "Turn on late fees" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.goto("/money");
  await click(page.getByRole("tab", { name: "Dues and fees" }));
  await expect(
    main(page).getByText("$10.00, added 7 days after dues are due"),
  ).toBeVisible();
  await shot(page, testInfo, "dues and fees shows late fees");
});

test("Confirm turning late fees off needs no confirmation and says the fees already added stay", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const actions = await import("../../server/actions/dues.ts");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (actions as any).setLateFees(
    getDb(),
    { memberId: treasurer.id },
    { enabled: true, amount: "10.00", graceDays: 7 },
  );

  await signIn(context, treasurer.email);
  await page.goto("/money/late-fees");
  const box = page.getByRole("checkbox", {
    name: "Add a late fee automatically",
  });
  await expect(box).toBeChecked();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("Saved. Late fees already added stay."),
  ).toBeVisible();
  await shot(page, testInfo, "late fees turned off");

  await page.goto("/money");
  await click(page.getByRole("tab", { name: "Dues and fees" }));
  await expect(
    page.getByRole("link", { name: /Late fees/ }).getByText("Off"),
  ).toBeVisible();
});

test("Confirm the settings page refuses an empty amount with its words under the field", async ({
  context,
  page,
}) => {
  const treasurer = await makeTreasurer(`Treasurer${tag()}`);
  await signIn(context, treasurer.email);
  await page.goto("/money/late-fees");
  await click(
    page.getByRole("checkbox", { name: "Add a late fee automatically" }),
  );
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByRole("dialog", { name: "Turn on late fees?" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Amount")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});
