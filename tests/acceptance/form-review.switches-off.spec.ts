import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) the page for one submission
// answers not found. The actions refusing is in form-review.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the page for one submission answers not found while the form-builder switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get(`/tasks/${ID}/members/${ID}`);
  expect(response.status()).toBe(404);
  const text = await response.text();
  expect(text).not.toContain("Send back");
  expect(text).not.toContain("Approve");
});
