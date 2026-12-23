// With every feature switch off (second server): HQ gives no member a way to
// connect to the messages service, and no page opens a connection.
import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no token is given and no page connects to the messages service while the switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const answer = await context.request.post("/api/messages/token", {
    headers: { origin: offURL },
  });
  expect(answer.status()).toBe(404);
  expect(await answer.text()).not.toContain("token");

  const connections: string[] = [];
  page.on("websocket", (socket) => connections.push(socket.url()));
  for (const path of ["/", "/events", "/settings/privacy"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
  }
  expect(connections).toEqual([]);
});
