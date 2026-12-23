import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) the route that opens an
// uploaded file answers not found. Uploading being refused is in
// form-uploads.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm opening an uploaded file answers not found while the form-builder switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get(`/tasks/${ID}/files/${ID}`, {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(404);
});
