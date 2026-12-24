// With every feature switch off (second server): the Messages pages answer not
// found and nothing points to them.
import { randomUUID } from "node:crypto";
import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { tokenRequests, watch } from "./messages-live-helpers";
import { makeMember, tag } from "./roster-helpers";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Messages pages and names answer not found while the switch is off, even for an admin", async ({
  context,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/messages",
    `/messages/${randomUUID()}`,
    "/api/messages/people",
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test("Confirm no menu entry, tab, profile button or privacy box leads to Messages while the switch is off", async ({
  context,
  page,
}) => {
  const other = await makeMember({ lastName: `Off${tag()}`, signIn: true });
  await signIn(context, SEEDED.plain);
  const noMessages = async () => {
    const paths = await page
      .getByRole("link")
      .evaluateAll((all) =>
        all.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const path of paths) expect(path).not.toMatch(/^\/messages($|\/)/);
  };
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: /^Messages/ })).toHaveCount(0);
  await noMessages();

  await page.goto(`/members/${other.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const main = page.getByRole("main");
  await expect(
    main
      .getByRole("button", { name: "Message", exact: true })
      .or(main.getByRole("link", { name: "Message", exact: true })),
  ).toHaveCount(0);
  await noMessages();

  await page.goto("/settings/privacy");
  await expect(
    page.getByRole("switch", { name: "Record my visits" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Messages", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("switch", { name: /Show when I.m online/ }),
  ).toHaveCount(0);
  await noMessages();
});

test("Confirm no page has a Messages bar, opens a messages connection or asks for a token while the switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  const { sockets } = watch(page);
  const tokens = tokenRequests(page);
  await page.clock.install();
  for (const path of ["/", "/events", "/settings/privacy"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Past any wait before connecting.
    await page.clock.runFor(10_000);
    await expect(
      page.getByRole("button", { name: /^Messages/ }),
      path,
    ).toHaveCount(0);
  }
  expect(sockets).toHaveLength(0);
  expect(tokens).toHaveLength(0);
});
