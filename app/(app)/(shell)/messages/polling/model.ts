import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { may } from "@/lib/messages/may";
import { type ChatView, LIMITS, type MessageView } from "@/lib/messages/shapes";
import { refusedSays } from "../changing/limits";
import { OFFLINE } from "../changing/model";
import type { MessagesModel, SendExtras, State } from "../model";

// Writing a poll, voting in one and ending your own. It draws nothing.

export type Poll = NonNullable<MessageView["poll"]>;

/** Whether this member may vote here now, and ask who did. */
export const canVote = (chat: ChatView, state: State) =>
  state.connection.is !== "paused" && may(chat.you, chat, "react");

// ---- A new poll ----

export type Written = { question: string; options: string[]; many: boolean };
/** What's missing: the question, options, or this one is there already. */
export type Missing = "question" | "options" | { same: number };

/** What's written, ready to send, or what's wrong with it. Empty options are left out. */
export function pollFrom({
  question,
  options,
  many,
}: Written):
  | { text: string; poll: NonNullable<SendExtras["poll"]> }
  | { missing: Missing } {
  const text = question.trim();
  if (!text) return { missing: "question" };
  const words = options.map((option) => option.trim());
  const given = words.filter(Boolean);
  if (given.length < 2) return { missing: "options" };
  const lower = words.map((option) => option.toLowerCase());
  const same = lower.findIndex((one, i) => one && lower.indexOf(one) < i);
  if (same >= 0) return { missing: { same } };
  return { text, poll: { options: given, many } };
}

export const canAddOption = (options: readonly string[]) =>
  options.length < LIMITS.pollOptions;

// ---- Voting ----

/** All they choose once they've tapped this option. */
export function afterTap({ many, yours }: Poll, option: number): number[] {
  if (yours.includes(option)) return yours.filter((one) => one !== option);
  return many ? [...yours, option].sort((a, b) => a - b) : [option];
}

/** The poll as it'll be once these are what this member chooses. */
export function withVote(poll: Poll, yours: number[]): Poll {
  const change = (i: number) =>
    Number(yours.includes(i)) - Number(poll.yours.includes(i));
  return {
    ...poll,
    yours,
    voters:
      poll.voters + Number(yours.length > 0) - Number(poll.yours.length > 0),
    options: poll.options.map((option, i) => ({
      ...option,
      votes: option.votes + change(i),
    })),
  };
}

const isSame = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((one) => b.includes(one));

/** Votes that aren't answered yet, by message. */
type Waiting = Readonly<Record<string, number[]>>;
const KEPT = "voting";
const NONE: Waiting = {};
export const votingIn = (state: State): Waiting =>
  (state.kept[KEPT] as Waiting | undefined) ?? NONE;

/** The newest vote in each poll, so an older answer changes nothing. */
const newest = new WeakMap<MessagesModel, Map<string, symbol>>();

/** A message of an open chat, as the service last sent it. */
export function pollIn(
  state: State,
  { chatId, id }: Pick<MessageView, "chatId" | "id">,
): Poll | null {
  const item = state.rooms[chatId]?.items.find((one) => one.id === id);
  return item?.kind === "message" ? item.poll : null;
}

/** Votes for an option, or takes that back. */
export async function vote(
  model: MessagesModel,
  message: Pick<MessageView, "chatId" | "id">,
  option: number,
) {
  const { chatId, id } = message;
  const poll = pollIn(model.state, message);
  if (!poll) return;
  if (model.state.connection.is !== "open") return void toast.error(OFFLINE);
  const waiting = votingIn(model.state)[id];
  // From what's on screen, so a second quick tap goes on from the first.
  const next = afterTap(waiting ? withVote(poll, waiting) : poll, option);
  const turns = newest.get(model) ?? new Map<string, symbol>();
  newest.set(model, turns);
  const turn = Symbol();
  turns.set(id, turn);
  model.keep(KEPT, { ...votingIn(model.state), [id]: next });

  const answer = await model.ask({
    type: "vote",
    chatId,
    messageId: id,
    options: next,
  });
  if (turns.get(id) !== turn) return;
  turns.delete(id);
  const { [id]: _settled, ...others } = votingIn(model.state);
  model.keep(KEPT, others);
  if (answer?.type === "done") return;
  // Ended or deleted meanwhile, which the chat says itself.
  const why = answer?.type === "refused" ? answer.why : null;
  if (why === "poll-ended" || why === "gone") return;
  // The answer can be lost when the vote wasn't.
  if (isSame(pollIn(model.state, message)?.yours ?? [], next)) return;
  toast.error(
    refusedSays(model, answer, "Couldn't save your vote. Try again."),
  );
}

// ---- Who voted ----

/** A busy poll changes many times a second, and each look counts for the day. */
const LOOK_AGAIN_MS = 1_000;

/**
 * Asks who chose each option, and again as the poll changes, at most once a
 * second. `show` gets the answer, or null when there was none. Stop it with
 * what this gives back.
 */
export function followVoters(
  model: MessagesModel,
  poll: Pick<MessageView, "chatId" | "id">,
  show: (chosen: string[][] | null) => void,
): () => void {
  let asked: Poll | null | undefined;
  let askedAt = -Infinity;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let looks = 0;
  let shown = 0;
  let isOver = false;

  async function look() {
    waiting = undefined;
    asked = pollIn(model.state, poll);
    askedAt = performance.now();
    const turn = ++looks;
    const answer = await model.ask({
      type: "voters",
      chatId: poll.chatId,
      messageId: poll.id,
    });
    // One that's slower than the look after it is out of date.
    if (isOver || turn < shown) return;
    shown = turn;
    show(answer?.type === "voters" ? answer.options : null);
  }

  function follow() {
    // Each change makes a new one, even when the counts come out the same.
    if (waiting !== undefined || pollIn(model.state, poll) === asked) return;
    const wait = askedAt + LOOK_AGAIN_MS - performance.now();
    if (wait <= 0) void look();
    else waiting = setTimeout(() => void look(), wait);
  }

  follow();
  const stop = model.subscribe(follow);
  return () => {
    isOver = true;
    clearTimeout(waiting);
    stop();
  };
}

// ---- Ending it ----

async function setEnded(
  model: MessagesModel,
  { chatId, id }: MessageView,
  ended: boolean,
): Promise<boolean> {
  if (model.state.connection.is !== "open") {
    toast.error(OFFLINE);
    return false;
  }
  const answer = await model.ask({
    type: "end-poll",
    chatId,
    messageId: id,
    ended,
  });
  if (answer?.type === "done") return true;
  toast.error(
    refusedSays(
      model,
      answer,
      ended
        ? "Couldn't end the poll. Try again."
        : "Couldn't open the poll again. Try again.",
    ),
  );
  return false;
}

export async function endPoll(model: MessagesModel, message: MessageView) {
  if (await setEnded(model, message, true))
    toast.success(
      "Poll ended for everyone.",
      withUndo(() => void setEnded(model, message, false)),
    );
}
