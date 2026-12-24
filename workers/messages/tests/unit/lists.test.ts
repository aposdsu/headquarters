import { expect, it } from "vitest";
import type { ChatView } from "../../../../lib/messages/contract.ts";
import { countsOf } from "../../src/parts/lists.ts";

const NOW = 1_000_000;

const chat = (you: Partial<ChatView["you"]>) => ({
  you: {
    inChat: true,
    leftHow: null,
    isAdmin: false,
    maySend: true,
    lets: [],
    unread: 0,
    markedUnread: false,
    mentionedBy: null,
    mutedUntil: null,
    mentionsThrough: true,
    pinnedAt: null,
    archived: false,
    ...you,
  },
});

it("counts chats with something new, without muted and archived ones", () => {
  expect(
    countsOf(
      [
        chat({}),
        chat({ unread: 7 }),
        chat({ markedUnread: true }),
        chat({ unread: 1, mutedUntil: "for-good" }),
        chat({ unread: 1, mutedUntil: NOW + 1 }),
        // This mute is over.
        chat({ unread: 1, mutedUntil: NOW }),
        chat({ archived: true }),
        chat({ unread: 1, archived: true }),
        chat({ unread: 1, archived: true, mutedUntil: "for-good" }),
      ],
      NOW,
    ),
  ).toEqual({
    unread: 3,
    archived: 3,
    archivedUnread: 2,
    muteEnds: NOW + 1,
  });
});
