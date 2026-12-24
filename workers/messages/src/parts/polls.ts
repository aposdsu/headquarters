import {
  LIMITS,
  type CommandOf,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { isGone, messageFor, tellChanged } from "../changing.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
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

/** The votes on these messages that this person may be shown, in no order. */
function votesOn(
  sql: SqlStorage,
  { chatId, blocked, outSince }: Visible,
  messageIds: readonly string[],
): { messageId: string; memberId: string; options: number[]; at: number }[] {
  // Not sorted here: that reads each row twice, for everyone looking. Each as its own value: as one, SQLite reads a row more for each. A query
  // takes 100 at most, and no page has as many messages.
  return sql
    .exec<Vote>(
      `SELECT message_id, member_id, options, at FROM votes
       WHERE chat_id = ? AND message_id IN (${messageIds.map(() => "?").join()})
         AND at < ?`,
      chatId,
      ...messageIds,
      outSince ?? Number.MAX_SAFE_INTEGER,
    )
    .toArray()
    .filter((one) => !blocked.has(one.member_id))
    .map((one) => ({
      messageId: one.message_id,
      memberId: one.member_id,
      options: JSON.parse(one.options) as number[],
      at: one.at,
    }));
}

function voters(
  { sql }: Chapter,
  { place }: From<"voters">,
  { requestId, messageId }: CommandOf<"voters">,
): MessagesEvent {
  const { poll } = pollFor(sql, place, messageId);
  mustVote(sql, place);
  // Whoever voted first is named first.
  const votes = votesOn(sql, place, [messageId]).sort((a, b) => a.at - b.at);
  return {
    type: "voters",
    requestId,
    messageId,
    options: poll.options.map((_, i) =>
      votes.flatMap((one) => (one.options.includes(i) ? [one.memberId] : [])),
    ),
  };
}

/** Erases someone's votes, and has every screen count again. */
function eraseVotesOf(chapter: Chapter, memberId: string): void {
  const { sql } = chapter;
  const polls = sql
    .exec<{ message_id: string }>(
      "SELECT message_id FROM votes WHERE member_id = ?",
      memberId,
    )
    .toArray();
  sql.exec("DELETE FROM votes WHERE member_id = ?", memberId);
  for (const { message_id } of polls) {
    const [row] = sql.exec<MessageRow & { chat_id: string }>(
      `SELECT ${MESSAGE_COLUMNS}, chat_id FROM messages WHERE id = ?`,
      message_id,
    );
    if (row && !isGone(row)) tellChanged(chapter, row.chat_id, row);
  }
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
  fill({ sql }, place, messages) {
    const polls = new Map(
      messages.flatMap(({ id, poll }) => (poll ? [[id, poll] as const] : [])),
    );
    if (polls.size === 0) return;
    for (const one of votesOn(sql, place, [...polls.keys()])) {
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
