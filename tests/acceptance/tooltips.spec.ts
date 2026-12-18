import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  expectInfoButton,
  expectNextTo,
  expectShown,
  leaveUntil,
  tabTo,
} from "./tooltip-helpers";

// Tooltips, the two kinds:
// - an icon-only button shows its aria-label in a tooltip on hover and on
//   keyboard focus (desktop and tablet; a phone has no hover, so its label is
//   for screen readers);
// - a term that needs explaining gets an info button named "About {term}",
//   walked through every rule by `expectInfoButton` (tooltip-helpers.ts).
//
// The places a term gets its info button are tested where the term shows:
// "About Testing" here (on the component examples page, since both end-to-end
// servers force every feature switch on), "About Runs out early" in
// system-page.spec.ts, "About needed by now" and "About Adjusted" in
// member-progress.spec.ts, and "About alert levels" in
// system-settings.alone.spec.ts.

test("Confirm the Testing label after a page title has an info button About Testing that explains it as a tooltip and a popover", async ({
  page,
}, testInfo) => {
  await page.goto("/test/components");

  // A title with no label has nothing to explain.
  await expect(
    page
      .getByTestId("page-title-plain")
      .getByRole("button", { name: /^About / }),
  ).toHaveCount(0);

  const frame = page.getByTestId("page-title-testing");
  const label = frame.getByText("Testing", { exact: true });
  const button = frame.getByRole("button", {
    name: "About Testing",
    exact: true,
  });
  await expect(button).toHaveCount(1);
  await expectNextTo(label, button);
  await expectInfoButton(page, testInfo, {
    button,
    text: "Only some people see this page for now. It isn't out for everyone yet.",
    shotName: "about-testing",
    outside: frame.getByRole("heading", { level: 1 }),
  });
});

test.describe("signed in", () => {
  needsDatabase();

  test("Confirm on a desktop an icon-only button shows its label in a tooltip on hover and on keyboard focus", async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), "A phone has no hover, so it shows no tooltip");
    const member = await makeMember({
      lastName: `Tooltip${tag()}`,
      signIn: true,
    });
    await signIn(context, member.email);
    await page.goto("/");

    const collapse = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(collapse).toHaveAttribute("aria-label", "Collapse sidebar");
    const tooltip = page.getByRole("tooltip", {
      name: "Collapse sidebar",
      exact: true,
    });
    await expect(tooltip).toHaveCount(0);

    await collapse.hover();
    await expect(tooltip).toBeVisible();
    await expectShown(page, "Collapse sidebar");
    await shot(page, testInfo, "icon-button-tooltip-hover");
    await leaveUntil(page, async () => (await tooltip.count()) === 0);
    await expectShown(page, "Collapse sidebar", false);

    await tabTo(page, collapse);
    await expect(tooltip).toBeVisible();
    await expectShown(page, "Collapse sidebar");
    await shot(page, testInfo, "icon-button-tooltip-focus");
  });
});
