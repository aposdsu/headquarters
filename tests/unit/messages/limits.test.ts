import { expect, it } from "vitest";
import { LIMITS, readCommand } from "@/lib/messages/contract";

/** The longest "mark" there is for this many chats. */
const mark = (chats: number) =>
  JSON.stringify({
    type: "mark",
    requestId: crypto.randomUUID(),
    chatIds: Array.from({ length: chats }, () => crypto.randomUUID()),
    unread: false,
    upTo: Number.MAX_SAFE_INTEGER,
  });

it("marks as many chats at once as it says, and no more", () => {
  const most = mark(LIMITS.chatsMarked);
  expect(new TextEncoder().encode(most).length).toBeLessThanOrEqual(
    LIMITS.commandBytes,
  );
  expect(readCommand(most)).toMatchObject({ ok: true });
  // Refused for how many there are, not for its size.
  expect(readCommand(mark(LIMITS.chatsMarked + 1))).toMatchObject({
    ok: false,
    why: "bad-request",
  });
});
