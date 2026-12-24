// Finishing two-step setup closes a member's connections. Turning two-step
// sign-in on is a setting for the whole chapter, so this runs apart.
import { expect, test } from "../support/test";
import {
  browserFor,
  closeBrowsers,
  deliverAccessEnded,
  gate,
  liveChat,
  liveMember,
  openChat,
  said,
  send,
} from "./messages-live-helpers";
import { needsDatabase } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { configure, setUpFromAccount } from "./two-step-sign-in-helpers";

needsDatabase();
test.afterEach(closeBrowsers);

test("Confirm after finishing two-step setup this browser waits and connects again by itself", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: false },
    });
    try {
      const b = await browserFor(browser, testInfo, bob);
      await openChat(b.page, chat.id, alice.name);
      const a = await browserFor(browser, testInfo, alice);
      const line = await gate(a.page);
      await openChat(a.page, chat.id, bob.name);

      // Counted first: the connections may close as soon as setup is saved.
      const attempts = line.attempts.length;
      await setUpFromAccount(await a.context.newPage());
      await deliverAccessEnded(alice.id);
      const ended = () => line.received.find((event) => event.type === "ended");
      await expect.poll(ended).toBeTruthy();
      await expect
        .poll(() => line.attempts.length, { timeout: 20_000 })
        .toBeGreaterThan(attempts);
      expect(line.attempts[attempts]).toBeGreaterThanOrEqual(
        (ended()!.askAgainAt as number) - 250,
      );
      await send(b.page, alice.name, "After two-step setup");
      await expect(said(a.page, "After two-step setup")).toBeVisible();
      expect(line.open()).toBe(1);
    } finally {
      await restore();
    }
  });
});
