import {
  LIMITS,
  type CommandOf,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { isGone, messageFor, tellChanged } from "../changing.ts";
import {
  readOnce,
  Refused,
  type Chapter,
  type From,
  type Once,
  type Part,
} from "../part.ts";
import {
  MESSAGE_COLUMNS,
  pollOf,
  type KeptPoll,
  type MessageRow,
} from "../view.ts";
import type { Visible } from "../visible.ts";
import { asked } from "./sending.ts";

/** A poll this person can see now, or why there's none. */
function pollFor(
  sql: SqlStorage,
  place: Visible,
  messageId: string,
): { row: MessageRow; poll: KeptPoll } {
  const row = messageFor(sql, place, messageId);
  if (isGone(row)) throw new Refused("gone");
  const poll = pollOf(row);
  if (!poll) throw new Refused("bad-request");
  return { row, poll };
}

/** Refuses whoever may not vote here, who isn't told who did either. */
function mustVote(sql: SqlStorage, place: Visible): void {
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "react");
  if (why) throw new Refused(why);
}

function vote(
  chapter: Chapter,
  { memberId, place }: From<"vote">,
  { chatId, messageId, options }: CommandOf<"vote">,
): void {
  const { sql } = chapter;
  const { row, poll } = pollFor(sql, place, messageId);
  mustVote(sql, place);
  if (poll.endedAt !== null) throw new Refused("poll-ended");
  const chosen = [...new Set(options)].sort((a, b) => a - b);
  if (
    chosen.some((one) => one >= poll.options.length) ||
    (!poll.many && chosen.length > 1)
  )
    throw new Refused("bad-request");

  const next = JSON.stringify(chosen);
  const [before] = sql.exec<{ options: string }>(
    "SELECT options FROM votes WHERE chat_id = ? AND message_id = ? AND member_id = ?",
    chatId,
    messageId,
    memberId,
  );
  if ((before?.options ?? "[]") === next) return;
  if (chosen.length === 0)
    sql.exec(
      "DELETE FROM votes WHERE chat_id = ? AND message_id = ? AND member_id = ?",
      chatId,
      messageId,
      memberId,
    );
  else
    sql.exec(
      `INSERT INTO votes (chat_id, message_id, member_id, options, at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET options = excluded.options, at = excluded.at`,
      chatId,
      messageId,
      memberId,
      next,
      Date.now(),
    );
  tellChanged(chapter, chatId, row);
}

/** Its maker's alone. An undo opens it again only for a while. */
function endPoll(
  chapter: Chapter,
  { memberId, place }: From<"end-poll">,
  { chatId, messageId, ended }: CommandOf<"end-poll">,
): void {
  const { sql } = chapter;
  const { row, poll } = pollFor(sql, place, messageId);
  if (row.sender_id !== memberId) throw new Refused("not-allowed");
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "write");
  if (why) throw new Refused(why);
  const { endedAt } = poll;
  if ((endedAt !== null) === ended) return;
  const now = Date.now();
  if (endedAt !== null && now > endedAt + LIMITS.reopenPollMs)
    throw new Refused("poll-ended");
  const next = JSON.stringify({
    ...poll,
    endedAt: ended ? now : null,
  } satisfies KeptPoll);
  sql.exec(
    "UPDATE messages SET poll = ? WHERE chat_id = ? AND n = ?",
    next,
    chatId,
    row.n,
  );
  tellChanged(chapter, chatId, { ...row, poll: next });
}

type Vote = {
  message_id: string;
  member_id: string;
  options: string;
  at: number;
};

/**
 * The votes on these messages that this person may be shown, in no order:
 * everyone's, or for someone who's out of the chat those from before they went.
 * Someone they blocked counts too, because the list is the group's.
 */
function votesOn(
  sql: SqlStorage,
  { chatId, outSince }: Visible,
  messageIds: readonly string[],
  once: Once,
): { messageId: string; memberId: string; options: number[]; at: number }[] {
  // Not sorted here: that reads each row twice. Each id as its own value: as
  // one, SQLite reads a row more for each. A query takes 100 at most, and no
  // page has as many messages.
  const votes = once(`votes ${messageIds.join()}`, () =>
    sql
      .exec<Vote>(
        `SELECT message_id, member_id, options, at FROM votes
         WHERE chat_id = ? AND message_id IN (${messageIds.map(() => "?").join()})`,
        chatId,
        ...messageIds,
      )
      .toArray()
      .map((one) => ({
        messageId: one.message_id,
        memberId: one.member_id,
        options: JSON.parse(one.options) as number[],
        at: one.at,
      })),
  );
  return outSince === null ? votes : votes.filter(({ at }) => at < outSince);
}

function voters(
  { sql }: Chapter,
  { place }: From<"voters">,
  { requestId, messageId }: CommandOf<"voters">,
): MessagesEvent {
  const { poll } = pollFor(sql, place, messageId);
  mustVote(sql, place);
  // Whoever voted first is named first.
  const votes = votesOn(sql, place, [messageId], readOnce()).sort(
    (a, b) => a.at - b.at,
  );
  return {
    type: "voters",
    requestId,
    messageId,
    options: poll.options.map((_, i) =>
      votes.flatMap((one) => (one.options.includes(i) ? [one.memberId] : [])),
    ),
  };
}

const MINUTE = 60_000;
/**
 * How many polls are counted again at a time. One reads each vote in it and a
 * few rows for everyone online: with 150 of both, about 800.
 */
const COUNTED_AT_ONCE = 5;
const COUNT_AGAIN = "count-polls-again";

/** Has every screen show how these polls stand now. */
function countAgain(chapter: Chapter, messageIds: readonly string[]): void {
  for (const messageId of messageIds) {
    const [row] = chapter.sql.exec<MessageRow & { chat_id: string }>(
      `SELECT ${MESSAGE_COLUMNS}, chat_id FROM messages WHERE id = ?`,
      messageId,
    );
    if (row && !isGone(row)) tellChanged(chapter, row.chat_id, row);
  }
}

/**
 * Erases all of someone's votes now, which is little to write. Screens count
 * again a few polls at a time, a minute apart: the newest first, and at once.
 */
function eraseVotesOf(chapter: Chapter, memberId: string): void {
  const { sql, later } = chapter;
  const polls = sql
    .exec<{ message_id: string; at: number }>(
      "SELECT message_id, at FROM votes WHERE member_id = ?",
      memberId,
    )
    .toArray()
    .sort((a, b) => b.at - a.at)
    .map((one) => one.message_id);
  sql.exec("DELETE FROM votes WHERE member_id = ?", memberId);
  countAgain(chapter, polls.slice(0, COUNTED_AT_ONCE));
  const thisMinute = Math.floor(Date.now() / MINUTE);
  for (let i = 1; i * COUNTED_AT_ONCE < polls.length; i++)
    later(
      (thisMinute + i) * MINUTE,
      COUNT_AGAIN,
      polls.slice(i * COUNTED_AT_ONCE, (i + 1) * COUNTED_AT_ONCE).join(),
    );
}

/**
 * Voting in a poll, ending one and who voted. What it asks is in its message.
 * A vote never makes a chat unread or moves it.
 */
export default {
  name: "polls",
  steps: {
    // One row for each person and not for each option: a vote that moves is one
    // write, and nobody can be counted twice, whatever a restore puts back.
    votes: `CREATE TABLE votes (
      chat_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      options TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (chat_id, message_id, member_id)
    ) WITHOUT ROWID`,
    // For erasing one person's, among everyone's.
    "votes-by-member": "CREATE INDEX votes_by_member ON votes (member_id)",
  },
  commands: { vote, "end-poll": endPoll, voters },
  due: {
    [COUNT_AGAIN]: (chapter, polls) => countAgain(chapter, polls.split(",")),
  },
  fill({ sql }, place, messages, once) {
    const polls = new Map(
      messages.flatMap(({ id, poll }) => (poll ? [[id, poll] as const] : [])),
    );
    if (polls.size === 0) return;
    for (const one of votesOn(sql, place, [...polls.keys()], once)) {
      const poll = polls.get(one.messageId)!;
      poll.voters += 1;
      for (const i of one.options) poll.options[i]!.votes += 1;
      if (one.memberId === place.memberId) poll.yours = one.options;
    }
  },
  erased: {
    message: ({ sql }, chatId, messageId) =>
      void sql.exec(
        "DELETE FROM votes WHERE chat_id = ? AND message_id = ?",
        chatId,
        messageId,
      ),
    member: eraseVotesOf,
    chat: ({ sql }, chatId) =>
      void sql.exec("DELETE FROM votes WHERE chat_id = ?", chatId),
  },
} satisfies Part;
