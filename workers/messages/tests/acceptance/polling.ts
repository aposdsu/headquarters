// What the tests of polls share: sending one, the three commands and what a
// screen is shown of the votes.
import { expect } from "vitest";
import type {
  Command,
  MessageView,
} from "../../../../lib/messages/contract.ts";
import { sendCommand, uuid, type Tab } from "./service.ts";
import { tick, type Said } from "./helpers.ts";

/** A message that asks a poll. The question is its words. */
export const pollMessage = (
  chatId: string,
  question: string,
  options: string[],
  many = false,
) =>
  ({
    ...sendCommand(chatId, question),
    poll: { options, many },
  }) satisfies Command;

/** Sends a poll, a second after whatever happened before it. */
export async function ask(
  tab: Tab,
  chatId: string,
  question: string,
  options: string[],
  many = false,
): Promise<Said> {
  tick();
  const command = pollMessage(chatId, question, options, many);
  const answer = await tab.ask(command);
  expect(answer, `the poll "${question}"`).toMatchObject({ type: "sent" });
  const { n, at } = answer as { type: "sent"; n: number; at: number };
  return { id: command.messageId, n, at, text: question };
}

/** Everything the member now chooses, by position. */
export const vote = (chatId: string, messageId: string, options: number[]) =>
  ({
    type: "vote",
    requestId: uuid(),
    chatId,
    messageId,
    options,
  }) satisfies Command;

export const ending = (chatId: string, messageId: string, ended = true) =>
  ({
    type: "end-poll",
    requestId: uuid(),
    chatId,
    messageId,
    ended,
  }) satisfies Command;

export const whoVoted = (chatId: string, messageId: string) =>
  ({
    type: "voters",
    requestId: uuid(),
    chatId,
    messageId,
  }) satisfies Command;

/** Who chose each option, with the names under each in a fixed order. */
export async function voters(
  tab: Tab,
  chatId: string,
  messageId: string,
): Promise<string[][]> {
  const command = whoVoted(chatId, messageId);
  const answer = await tab.ask(command);
  expect(answer, `who voted, asked by ${tab.who.name}`).toMatchObject({
    type: "voters",
    requestId: command.requestId,
    messageId,
  });
  return (answer as { type: "voters"; options: string[][] }).options.map(
    (one) => [...one].sort(),
  );
}

/** The counts of a poll as this member was shown them. */
export function tally(message: MessageView) {
  const poll = message.poll!;
  expect(poll, "the message has its poll").not.toBeNull();
  return {
    votes: poll.options.map((option) => option.votes),
    voters: poll.voters,
    yours: [...poll.yours].sort(),
  };
}
