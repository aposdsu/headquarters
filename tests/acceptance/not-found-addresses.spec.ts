import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { events } from "../../server/db/schema.ts";
import { tag } from "./roster-helpers";
import { SEEDED, needsDatabase, shot } from "./shell-helpers";

// An address that holds a made-up id (36 dashes: the right shape for an id,
// but no record) answers the Not found page, never the error page, on every
// page that opens one record by its id.

needsDatabase();

const NO_ID = "-".repeat(36);
const ADDRESSES = [
  `/events/${NO_ID}`,
  `/tasks/${NO_ID}`,
  `/requirements/${NO_ID}`,
  `/money/budgets/${NO_ID}`,
  `/money/members/${NO_ID}`,
];

test("Confirm an address with an id that holds no record shows the Not found page, not the error page", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  for (const address of ADDRESSES) {
    await page.goto(address);
    await expect(
      page.getByRole("heading", { name: "This is no longer available" }),
      address,
    ).toBeVisible();
    await expect(page.getByText("Something went wrong"), address).toHaveCount(
      0,
    );
  }
  await shot(page, testInfo, "not-found-address");
});

test("Confirm a Groups address with an id that holds no position ignores it and shows the Groups list", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(`/groups?position=${NO_ID}`);
  await expect(
    page.getByRole("heading", { name: "Groups and positions" }).first(),
  ).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "This is no longer available" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "groups-unknown-position");
});

test("Confirm an event that exists still shows its page", async ({
  context,
  page,
}, testInfo) => {
  const title = `Found dinner ${tag()}`;
  const startsAt = new Date(Date.now() + 14 * 24 * 3_600_000);
  const [event] = await getDb()
    .insert(events)
    .values({
      title,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
    })
    .returning({ id: events.id });
  await signIn(context, SEEDED.admin);
  await page.goto(`/events/${event!.id}`);
  await expect(
    page.getByRole("heading", { name: title }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "This is no longer available" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "event-still-shows");
});
