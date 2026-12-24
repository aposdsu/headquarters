// With every feature switch off (second server): the Message reports pages answer
// not found and nothing points to them.
import { randomUUID } from "node:crypto";
import { baseURL, offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { makeReport, removeReports } from "./message-reports-helpers";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

needsDatabase();
test.use({ baseURL: offURL });
test.afterEach(removeReports);

test("Confirm the Message reports pages answer not found and no menu entry leads there while the switch is off, even for an admin", async ({
  context,
  page,
}) => {
  const report = await makeReport();
  await signIn(context, SEEDED.admin);
  const paths = [
    "/message-reports",
    "/message-reports?tab=closed",
    `/message-reports/${report.id}`,
    `/message-reports/${randomUUID()}`,
  ];
  // The same report opens where the switch is on, so these are the right addresses.
  if (switchOn("messages")) {
    await page.goto(`${baseURL}/message-reports/${report.id}`);
    await expect(
      page.getByRole("heading", {
        name: `Report about ${report.reported.name}`,
      }),
    ).toBeVisible();
  }

  for (const path of paths) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: "Message reports" })).toHaveCount(
    0,
  );
  const linked = await page
    .getByRole("link")
    .evaluateAll((all) =>
      all.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const path of linked) expect(path).not.toMatch(/^\/message-reports/);
});
