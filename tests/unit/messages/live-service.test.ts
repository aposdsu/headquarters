import { afterEach, beforeEach, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  startChatWith: vi.fn(),
  blockMember: vi.fn(),
  unblockMember: vi.fn(),
  addToGroup: vi.fn(),
  removeFromGroup: vi.fn(),
  whoRunsItNext: vi.fn(),
  leaveTheGroup: vi.fn(),
  setGroupAdmin: vi.fn(),
  saveGroupDetails: vi.fn(),
}));
vi.mock("@/app/(app)/(shell)/messages/actions", () => actions);

import { liveService } from "@/app/(app)/(shell)/messages/live-service";

// What the page is told when HQ says yes, says no, or says nothing.

const service = liveService("me");
const refused = (fieldErrors: Record<string, string[]>) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors,
});

/** Each change, with the action it asks and what it sends. */
const CHANGES = [
  ["block", () => service.block("a"), actions.blockMember, { memberId: "a" }],
  [
    "unblock",
    () => service.unblock("a"),
    actions.unblockMember,
    { memberId: "a" },
  ],
  [
    "addPeople",
    () => service.addPeople("c", ["a"]),
    actions.addToGroup,
    { chatId: "c", memberIds: ["a"] },
  ],
  [
    "removePerson",
    () => service.removePerson("c", "a"),
    actions.removeFromGroup,
    { chatId: "c", memberId: "a" },
  ],
  [
    "leaveGroup",
    () => service.leaveGroup("c"),
    actions.leaveTheGroup,
    { chatId: "c" },
  ],
  [
    "setAdmin",
    () => service.setAdmin("c", "a", true),
    actions.setGroupAdmin,
    { chatId: "c", memberId: "a", isAdmin: true },
  ],
  [
    "saveDetails",
    () => service.saveDetails("c", { name: null }),
    actions.saveGroupDetails,
    { chatId: "c", name: null },
  ],
] as const;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it.each(CHANGES)("%s is saved", async (_, change, action, sent) => {
  action.mockResolvedValue({ ok: true, data: undefined });
  expect(await change()).toEqual({ ok: true });
  expect(action).toHaveBeenCalledWith(sent);
});

it.each(CHANGES)(
  "%s says why not, in HQ's words",
  async (_, change, action) => {
    action.mockResolvedValue(refused({ people: ["They can't be added."] }));
    expect(await change()).toEqual({
      ok: false,
      words: "They can't be added.",
    });
    action.mockResolvedValue({ ok: false, error: "forbidden" });
    expect(await change()).toEqual({ ok: false, words: null });
  },
);

it.each(CHANGES)(
  "%s fails after 15 seconds without an answer, or when the request does",
  async (_, change, action) => {
    action.mockReturnValue(new Promise(() => {}));
    const waiting = change();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await waiting).toEqual({ ok: false, words: null });
    action.mockRejectedValue(new Error("No connection."));
    expect(await change()).toEqual({ ok: false, words: null });
  },
);

it("answers with the group that has exactly these people already", async () => {
  actions.addToGroup.mockResolvedValue(
    refused({
      "same-people": ["You already have a chat with these people"],
      "chat-id": ["other"],
    }),
  );
  expect(await service.addPeople("c", ["a"])).toEqual({
    ok: false,
    words: null,
    existing: "other",
  });
});

it("says who runs a group next, that nobody has to, or that it isn't known", async () => {
  actions.whoRunsItNext.mockResolvedValueOnce({ ok: true, data: "a" });
  expect(await service.nextAdmin("c")).toBe("a");
  actions.whoRunsItNext.mockResolvedValueOnce({ ok: true, data: null });
  expect(await service.nextAdmin("c")).toBeNull();
  actions.whoRunsItNext.mockResolvedValueOnce({
    ok: false,
    error: "not-found",
  });
  await expect(service.nextAdmin("c")).rejects.toThrow();
});
