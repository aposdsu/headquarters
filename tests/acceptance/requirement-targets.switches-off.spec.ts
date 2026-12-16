import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server, port 3101) the page for one
// member on one requirement answers not found, even for the executive board.
// The actions refusing is in requirement-targets.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";

test("Confirm the page for one member's required amount answers not found while the requirements switch is off", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [
    `/requirements/${ID}/members/${ID}`,
    `/requirements/${ID}?tab=required-amounts`,
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).not.toContain("Adjust");
  }
});
