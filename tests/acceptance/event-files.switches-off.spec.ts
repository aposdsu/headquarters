import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) an event's file link answers
// not found, even for the executive board. The actions refusing is in
// event-files.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const EVENT = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
const FILE = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a12";

test("Confirm an event's file link answers not found while the events switch is off", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get(`/events/${EVENT}/files/${FILE}`, {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(404);
});
