import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
// The chapter's chats have actions of their own, which nothing here asks.
vi.mock("@/app/(app)/(shell)/messages/chapter/actions", () => ({}));

import { liveService } from "@/app/(app)/(shell)/messages/live-service";

// What the page is told when HQ says yes, says no, or says nothing.

const service = liveService("me");
const refused = (fieldErrors: Record<string, string[]>) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors,
});

/** So the page can say it may be the connection. */
const NO_ANSWER = { ok: false, words: null, unanswered: true };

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
    expect(await waiting).toEqual(NO_ANSWER);
    action.mockRejectedValue(new Error("No connection."));
    expect(await change()).toEqual(NO_ANSWER);
  },
);

describe("starting a group again after the first try's answer was lost", () => {
  const started = (chat: object) => ({
    ok: true,
    data: { kind: "group", existing: true, ...chat },
  });
  /** Tries once without an answer, and says the id it sent. */
  async function loseOne() {
    actions.startChatWith.mockRejectedValueOnce(new Error("No connection."));
    expect((await service.startChat(["a", "b"], "Road trip")).ok).toBe(false);
    return actions.startChatWith.mock.lastCall![0].id as string;
  }

  it("saves its new name to the chat the first try made", async () => {
    const id = await loseOne();
    actions.startChatWith.mockResolvedValue(started({ id, name: "Road trip" }));
    actions.saveGroupDetails.mockResolvedValue({ ok: true, data: undefined });
    expect(await service.startChat(["b", "a"], "Beach trip")).toEqual({
      ok: true,
      chatId: id,
      existing: true,
    });
    expect(actions.startChatWith.mock.lastCall![0].id).toBe(id);
    expect(actions.saveGroupDetails).toHaveBeenCalledExactlyOnceWith({
      chatId: id,
      name: "Beach trip",
    });
  });

  it("never renames a chat they already had", async () => {
    await loseOne();
    actions.startChatWith.mockResolvedValue(
      started({ id: "older", name: "Friends" }),
    );
    expect(await service.startChat(["a", "b"], "Beach trip")).toMatchObject({
      chatId: "older",
    });
    expect(actions.saveGroupDetails).not.toHaveBeenCalled();
  });

  it("is another chat when it's for other people, or once it was answered", async () => {
    const id = await loseOne();
    actions.startChatWith.mockResolvedValue(started({ id: "x", name: null }));
    await service.startChat(["a", "c"]);
    const second = actions.startChatWith.mock.lastCall![0].id;
    await service.startChat(["a", "c"]);
    const third = actions.startChatWith.mock.lastCall![0].id;
    expect(new Set([id, second, third]).size).toBe(3);
  });
});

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
