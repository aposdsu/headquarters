import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) the budget pages answer not
// found, even for the Treasurer. The actions refusing with the ledger switch
// off are in budgets.test.ts, and no menu entry or link into Money while the
// switches are off is covered by ledger.switches-off.spec.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the budgets list and a budget's page answer not found while the switches are off, even for the Treasurer", async ({
  context,
}) => {
  await signIn(context, SEEDED.treasurer);
  for (const path of [
    "/money/budgets",
    "/money/budgets/00000000-0000-4000-8000-000000000000",
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});
