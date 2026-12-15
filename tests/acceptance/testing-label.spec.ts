import { test, expect } from "../support/test";

// The "Testing" label after a page title. Both end-to-end servers force every
// switch, so a real "some people" switch can't be driven here: which features
// are being tested is checked in testers-group.test.ts, and this checks what a
// page frame draws on the component examples page (/test/components):
//   data-testid="page-title-testing"  a page title for a feature being tested
//   data-testid="page-title-plain"    a page title for any other page
// The label is a default status label whose text is "Testing"; it follows the
// h1 title, and navigation items never get one.

test("Confirm a page for a feature being tested shows the Testing label after its title", async ({
  page,
}) => {
  await page.goto("/test/components");
  const frame = page.getByTestId("page-title-testing");
  await expect(frame).toBeVisible();
  const title = frame.getByRole("heading", { level: 1 });
  await expect(title).toBeVisible();
  const label = frame.getByText("Testing", { exact: true });
  await expect(label).toBeVisible();
  await expect(label).toHaveCount(1);

  // It comes after the title in reading order.
  const after = await title.evaluate(
    (h1, el) => {
      return !!(h1.compareDocumentPosition(el as Node) & 4);
    },
    await label.elementHandle(),
  );
  expect(after, "the label follows the title").toBe(true);
});

test("Confirm a page that isn't being tested shows its title with no label", async ({
  page,
}) => {
  await page.goto("/test/components");
  const frame = page.getByTestId("page-title-plain");
  await expect(frame).toBeVisible();
  await expect(frame.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(frame.getByText("Testing")).toHaveCount(0);
});
