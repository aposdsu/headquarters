import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import {
  afterTap,
  followVoters,
  pollFrom,
  vote,
  votingIn,
  withVote,
} from "@/app/(app)/(shell)/messages/polling/model";
import type { Command } from "@/lib/messages/contract";
import type { MessageView } from "@/lib/messages/shapes";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// Writing a poll, and voting in one as Maya.

const { maya, jordan } = MEMBERS;
const chatId = CHATS.jordan;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(toast, "error").mockReturnValue("");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(10);
const said = () => vi.mocked(toast.error).mock.calls.map(([words]) => words);

/** Maya's tab with a poll in it, and a way to lose what the service answers. */
async function begin(many = false) {
  const service = createStandIn();
  const connection = service.connect(maya);
  const asked: Command[] = [];
  let isLosing = false;
  const send = connection.send.bind(connection);
  connection.send = (command) => {
    asked.push(command);
    return isLosing ? "sent" : send(command);
  };
  const model = createModel();
  model.start(connection);
  await settle();
  model.open(chatId);
  await settle();
  model.send(chatId, "Pizza?", { poll: { options: ["Yes", "No"], many } });
  await settle();
  const message = () =>
    model.state.rooms[chatId]!.items.findLast(
      (item): item is MessageView => item.kind === "message",
    )!;
  const shown = () => {
    const { id, poll } = message();
    const waiting = votingIn(model.state)[id];
    const { options, voters, yours } = waiting
      ? withVote(poll!, waiting)
      : poll!;
    return { votes: options.map(({ votes }) => votes), voters, yours };
  };
  return {
    service,
    model,
    asked,
    message,
    shown,
    votes: () =>
      asked.flatMap((one) => (one.type === "vote" ? [one.options] : [])),
    lose: () => void (isLosing = true),
  };
}

describe("a new poll", () => {
  const written = (question: string, ...options: string[]) =>
    pollFrom({ question, options, many: false });

  it("is trimmed, without its empty options", () => {
    expect(written(" Pizza? ", "Yes ", "", " No")).toEqual({
      text: "Pizza?",
      poll: { options: ["Yes", "No"], many: false },
    });
  });

  it("says the first thing that's missing", () => {
    expect(written(" ", "Yes")).toEqual({ missing: "question" });
    expect(written("Pizza?", "Yes", " ")).toEqual({ missing: "options" });
    // Where it is among all the fields, empty ones too.
    expect(written("Pizza?", "Yes", "", "No", "yes ")).toEqual({
      missing: { same: 3 },
    });
  });
});

describe("voting", () => {
  it("moves with one choice, and adds with more", () => {
    const poll = {
      options: [
        { text: "Yes", votes: 1 },
        { text: "No", votes: 2 },
      ],
      many: false,
      voters: 3,
      yours: [0],
      endedAt: null,
    };
    expect(afterTap(poll, 1)).toEqual([1]);
    expect(afterTap(poll, 0)).toEqual([]);
    expect(afterTap({ ...poll, many: true }, 1)).toEqual([0, 1]);
    expect(withVote(poll, [])).toMatchObject({
      options: [{ votes: 0 }, { votes: 2 }],
      voters: 2,
    });
  });

  it("counts at once, and quick taps settle on the newest", async () => {
    const { model, message, shown, votes } = await begin();
    void vote(model, message(), 0);
    expect(shown()).toEqual({ votes: [1, 0], voters: 1, yours: [0] });
    void vote(model, message(), 1);
    expect(shown()).toEqual({ votes: [0, 1], voters: 1, yours: [1] });
    await settle();
    expect(votingIn(model.state)).toEqual({});
    expect(shown()).toEqual({ votes: [0, 1], voters: 1, yours: [1] });
    expect(votes()).toEqual([[0], [1]]);
    expect(said()).toEqual([]);
  });

  it("goes on from the first of two taps where more than one is allowed", async () => {
    const { model, message, shown, votes } = await begin(true);
    void vote(model, message(), 0);
    void vote(model, message(), 1);
    await settle();
    expect(votes()).toEqual([[0], [0, 1]]);
    expect(shown()).toEqual({ votes: [1, 1], voters: 1, yours: [0, 1] });
  });

  it("goes back and says so when no answer comes, but not when only the answer was lost", async () => {
    const { service, model, message, shown, lose } = await begin();
    lose();
    void vote(model, message(), 0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown()).toEqual({ votes: [0, 0], voters: 0, yours: [] });
    expect(said()).toEqual(["Couldn't save your vote. Try again."]);

    void vote(model, message(), 1);
    service.change(maya, {
      type: "vote",
      chatId,
      messageId: message().id,
      options: [1],
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown()).toEqual({ votes: [0, 1], voters: 1, yours: [1] });
    expect(said()).toHaveLength(1);
  });

  it("shows other people's votes meanwhile, and says nothing when it ended first", async () => {
    const { service, model, message, shown } = await begin();
    service.change(jordan, {
      type: "vote",
      chatId,
      messageId: message().id,
      options: [0],
    });
    await settle();
    expect(shown()).toEqual({ votes: [1, 0], voters: 1, yours: [] });
    service.change(maya, {
      type: "end-poll",
      chatId,
      messageId: message().id,
      ended: true,
    });
    void vote(model, message(), 0);
    await settle();
    expect(shown()).toEqual({ votes: [1, 0], voters: 1, yours: [] });
    expect(message().poll!.endedAt).not.toBeNull();
    expect(said()).toEqual([]);
  });
});

describe("who voted", () => {
  it("follows a busy poll, asking at most once a second", async () => {
    const { service, model, message, asked } = await begin();
    const looks = () => asked.filter((one) => one.type === "voters").length;
    let chosen: string[][] | null = null;
    const stop = followVoters(model, message(), (now) => (chosen = now));
    await settle();
    expect(chosen).toEqual([[], []]);

    for (let i = 0; i < 15; i++) {
      service.change(jordan, {
        type: "vote",
        chatId,
        messageId: message().id,
        options: [i % 2],
      });
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(looks()).toBe(2);
    // The last change is never missed.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(looks()).toBe(3);
    expect(chosen).toEqual([[jordan], []]);

    stop();
    service.change(jordan, {
      type: "vote",
      chatId,
      messageId: message().id,
      options: [],
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(looks()).toBe(3);
  });
});
