import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";
import { makeAudienceEvent } from "./events-helpers";

// With every feature switch off (second server) the Carpools page answers not
// found and nothing links to it. The actions refusing is in carpools.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the Carpools page answers not found while the carpools switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get(`/events/${ID}/carpools`);
  expect(response.status()).toBe(404);
});

test("Confirm no menu entry or link points to carpools", async ({
  context,
  page,
}) => {
  const id = await makeAudienceEvent({ title: `Off carpools ${Date.now()}` });
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await expect(page.getByRole("link", { name: /carpools/i })).toHaveCount(0);
  await page.goto(`/events/${id}`);
  await expect(page.getByRole("link", { name: /carpools/i })).toHaveCount(0);
});
