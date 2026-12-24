import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canEdit,
  changingIn,
  changingOf,
  pillsOf,
  withYours,
} from "@/app/(app)/(shell)/messages/changing/model";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import type { MessageView } from "@/lib/messages/shapes";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// Reacting to a message, and editing or deleting your own, as Maya.

const { maya, jordan } = MEMBERS;
const chatId = CHATS.jordan;
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(toast, "error").mockReturnValue("");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(10);

async function begin() {
  const service = createStandIn();
  const model = createModel();
  model.start(service.connect(maya));
  await settle();
  model.open(chatId);
  await settle();
  model.send(chatId, "See you their");
  await settle();
  const newest = () =>
    model.state.rooms[chatId]!.items.findLast(
      (item): item is MessageView => item.kind === "message",
    )!;
  const doing = () => changingIn(model.state);
  return { service, model, changing: changingOf(model), doing, newest };
}
const said = () => vi.mocked(toast.error).mock.calls.map(([words]) => words);

const kinds = (...all: [string, number, boolean?][]) =>
  all.map(([emoji, count, yours]) => ({
    emoji,
    memberIds: Array.from({ length: count }, (_, i) =>
      yours && i === 0 ? maya : `${emoji}${i}`,
    ),
  }));

describe("the pills under a message", () => {
  it("are all there up to four kinds", () => {
    const four = kinds(["👍", 4], ["😂", 3], ["🎉", 2], ["😮", 1]);
    expect(pillsOf(four, maya)).toEqual({ shown: four, more: 0 });
  });

  it("are the three most used and a count of the rest beyond that, always with yours", () => {
    const rest: [string, number][] = [
      ["👍", 4],
      ["😂", 3],
      ["🎉", 2],
    ];
    const names = (all: ReturnType<typeof kinds>) => {
      const { shown, more } = pillsOf(all, maya);
      return [...shown.map((one) => one.emoji), more];
    };
    expect(names(kinds(...rest, ["😮", 1], ["😢", 1]))).toEqual([
      "👍",
      "😂",
      "🎉",
      2,
    ]);
    expect(names(kinds(...rest, ["😮", 1], ["😢", 1, true]))).toEqual([
      "👍",
      "😂",
      "😢",
      2,
    ]);
  });

  it("move yours from one to another, and leave out one nobody has", () => {
    const before = kinds(["😂", 2], ["👍", 1, true]);
    expect(withYours(before, maya, "😂")).toEqual([
      { emoji: "😂", memberIds: ["😂0", "😂1", maya] },
    ]);
    expect(withYours(before, maya, null)).toEqual(kinds(["😂", 2]));
    expect(withYours(before, maya, "👍")).toBe(before);
    // What was given isn't changed.
    expect(before).toEqual(kinds(["😂", 2], ["👍", 1, true]));
  });
});

describe("reacting", () => {
  it("shows at once, and the same one again takes it back", async () => {
    const { changing, doing, newest } = await begin();
    void changing.react(newest(), maya, "❤️");
    expect(doing().reacting).toEqual({ [newest().id]: "❤️" });
    await settle();
    expect(doing().reacting).toEqual({});
    expect(newest().reactions).toEqual([{ emoji: "❤️", memberIds: [maya] }]);
    void changing.react(newest(), maya, "❤️");
    await settle();
    expect(newest().reactions).toEqual([]);
  });

  it("ends on the last one chosen, however fast", async () => {
    const { changing, doing, newest } = await begin();
    const message = newest();
    for (const emoji of ["❤️", "😂", "😂", "🎉"])
      void changing.react(message, maya, emoji);
    expect(doing().reacting).toEqual({ [message.id]: "🎉" });
    await settle();
    expect(doing().reacting).toEqual({});
    expect(newest().reactions).toEqual([{ emoji: "🎉", memberIds: [maya] }]);
  });

  it("goes back and says so when it's refused or offline", async () => {
    const { service, changing, doing, newest } = await begin();
    service.behave({ failing: true });
    void changing.react(newest(), maya, "❤️");
    await settle();
    expect(doing().reacting).toEqual({});
    service.behave({ failing: false, offline: true });
    void changing.react(newest(), maya, "❤️");
    expect(doing().reacting).toEqual({});
    expect(said()).toEqual([
      "Couldn't add your reaction. Try again.",
      "You're offline, so that didn't save. Try again once you're back.",
    ]);
    expect(newest().reactions).toEqual([]);
  });
});

describe("editing", () => {
  it("is for your own words, for 5 minutes, where you can write", async () => {
    const { service, model, newest } = await begin();
    const can = (mine = true, after = 0) =>
      canEdit(model.state.chats[chatId]!, newest(), mine, newest().at + after);
    expect(can()).toBe(true);
    expect(can(true, 5 * MINUTE)).toBe(true);
    expect(can(true, 5 * MINUTE + 1)).toBe(false);
    expect(can(false)).toBe(false);
    const you = model.state.you!;
    service.tell(maya, { type: "you", you: { ...you, maySend: false } });
    await settle();
    expect(can()).toBe(false);
  });

  it("saves the new words and leaves what was typed", async () => {
    const { model, changing, doing, newest } = await begin();
    model.setDraft(chatId, "Half a thought");
    changing.startEditing(newest());
    changing.setEdited(chatId, " See you there ");
    void changing.saveEdited(chatId);
    expect(doing().editing[chatId]?.saving).toBe(true);
    await settle();
    expect(doing().editing).toEqual({});
    expect(newest()).toMatchObject({ text: "See you there" });
    expect(newest().editedAt).not.toBeNull();
    expect(model.state.drafts[chatId]).toBe("Half a thought");
  });

  it("keeps the words in the box when the 5 minutes ran out, with what was typed", async () => {
    const { model, changing, doing, newest } = await begin();
    model.setDraft(chatId, "Half a thought");
    changing.startEditing(newest());
    changing.setEdited(chatId, "See you there");
    vi.setSystemTime(Date.now() + 6 * MINUTE);
    void changing.saveEdited(chatId);
    await settle();
    const words = "See you there\nHalf a thought";
    expect(doing()).toMatchObject({
      editing: {},
      tooLate: { [chatId]: words },
    });
    expect(model.state.drafts[chatId]).toBe(words);
    expect(newest().text).toBe("See you their");
    expect(said()).toEqual([]);
  });

  it("stays open with its words when it couldn't be saved", async () => {
    const { service, changing, doing, newest } = await begin();
    changing.startEditing(newest());
    changing.setEdited(chatId, "See you there");
    service.behave({ failing: true });
    void changing.saveEdited(chatId);
    await settle();
    expect(doing().editing[chatId]).toMatchObject({
      text: "See you there",
      saving: false,
    });
    expect(said()).toEqual(["Couldn't save your change. Try again."]);
  });
});

describe("editing a message that's deleted on another device", () => {
  it("ends, and leaves what was typed", async () => {
    const { service, model, changing, doing, newest } = await begin();
    model.setDraft(chatId, "Half a thought");
    const messageId = newest().id;
    changing.startEditing(newest());
    changing.setEdited(chatId, "See you there");
    service.change(maya, { type: "delete", chatId, messageId });
    await settle();
    expect(doing().editing).toEqual({});
    expect(model.state.drafts[chatId]).toBe("Half a thought");
  });

  it("ends on Save when this one hadn't heard", async () => {
    const { service, model, changing, doing, newest } = await begin();
    const message = newest();
    changing.startEditing(message);
    // As after a reconnect, when it's further back than what's loaded.
    model.state.rooms[chatId]!.items = [];
    service.change(maya, { type: "delete", chatId, messageId: message.id });
    await settle();
    expect(doing().editing[chatId]).toBeDefined();
    changing.setEdited(chatId, "See you there");
    void changing.saveEdited(chatId);
    await settle();
    expect(doing().editing).toEqual({});
    expect(said()).toEqual([]);
  });
});

describe("deleting", () => {
  it("takes the words away and ends an edit of it", async () => {
    const { changing, doing, newest } = await begin();
    changing.startEditing(newest());
    const deleted = changing.remove(newest());
    await settle();
    expect(await deleted).toBe(true);
    expect(newest()).toMatchObject({ gone: "deleted", text: "" });
    expect(doing().editing).toEqual({});
  });

  it("changes nothing and says so when it's refused", async () => {
    const { service, changing, newest } = await begin();
    service.behave({ failing: true });
    const deleted = changing.remove(newest());
    await settle();
    expect(await deleted).toBe(false);
    expect(said()).toEqual(["Couldn't delete the message. Try again."]);
    expect(newest().gone).toBeNull();
  });
});

describe("a message sent again that had arrived after all", () => {
  /** It arrives, this tab never hears so, and another tab changes it. */
  async function sentAgain(change: { edit: string } | "delete") {
    const service = createStandIn();
    const model = createModel();
    const tab = service.connect(maya);
    let hears = true;
    const connection: typeof tab = Object.assign(Object.create(tab), {
      onEvent: (listener: Parameters<typeof tab.onEvent>[0]) =>
        tab.onEvent((event) => {
          if (hears || event.type !== "sent") listener(event);
        }),
    });
    model.start(connection, maya);
    model.open(chatId);
    await settle();
    hears = false;
    model.send(chatId, "Meet at five");
    await settle();
    const messageId = model.state.unsent[0]!.id;
    service.change(
      maya,
      change === "delete"
        ? { type: "delete", chatId, messageId }
        : { type: "edit", chatId, messageId, text: change.edit },
    );
    await settle();
    hears = true;
    model.sendAgain(messageId);
    await settle();
    expect(model.state.unsent).toEqual([]);
    return model.state.rooms[chatId]!.items.filter(
      (item) => item.id === messageId,
    );
  }

  it("shows the newer words", async () => {
    expect(await sentAgain({ edit: "Meet at six" })).toMatchObject([
      { text: "Meet at six", editedAt: expect.any(Number) },
    ]);
  });

  it("stays deleted", async () => {
    expect(await sentAgain("delete")).toMatchObject([
      { text: "", gone: "deleted" },
    ]);
  });
});

it("follows what someone else does to a message", async () => {
  const { service, model, newest } = await begin();
  service.write({ chatId, from: jordan, text: "Running late" });
  await settle();
  const messageId = newest().id;
  service.change(jordan, { type: "edit", chatId, messageId, text: "On time" });
  await settle();
  expect(newest()).toMatchObject({ id: messageId, text: "On time" });
  // The list shows it too.
  const last = () => model.state.chats[chatId]!.last;
  expect(last()).toMatchObject({ id: messageId, text: "On time" });
  service.change(jordan, { type: "delete", chatId, messageId });
  await settle();
  expect(newest()).toMatchObject({ id: messageId, text: "", gone: "deleted" });
  expect(last()).toMatchObject({ id: messageId, text: "", gone: "deleted" });
});
