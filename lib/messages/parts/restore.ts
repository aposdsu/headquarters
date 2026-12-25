import { z } from "zod";
import { nothing, part } from "../part.ts";
import { at, id } from "../shapes.ts";

/**
 * What belongs to messages: tables with a `chat_id`, a `message_id` and, for
 * what one person did, a `member_id`.
 */
export const WITH_MESSAGES = [
  "reactions",
  "votes",
  "earlier_wording",
  "files",
] as const;
/**
 * The service's tables that a chat is put back in, in the order to send them.
 * What belongs to messages goes before them, because it comes back only with one
 * that's missing. Places go last, by when the numbers they point to are right.
 */
export const RESTORED_TABLES = [
  "chats",
  ...WITH_MESSAGES,
  "messages",
  "seats",
] as const;

/**
 * How many rows restores may write in one day: half of what the free plan lets
 * the whole service write, so Messages goes on for everyone else. A restore
 * that needs more stops there and carries on another day.
 */
export const ROWS_A_DAY = 50_000;

const count = z.int().nonnegative();
/** One row of a table in the copy, by column. The service checks each column itself. */
const row = z.array(z.union([z.string(), z.number(), z.null()])).max(50);

/** Rows of one table of the copy: a few hundred, each with its columns in this order. */
const rows = {
  columns: z.array(z.string().min(1).max(50)).min(1).max(50),
  rows: z.array(row).min(1).max(500),
};

/** Putting one chat back as it was. These have a key no other call uses. */
export default part({
  commands: [],
  events: [],
  calls: [
    {
      /** Only counts, and it changes nothing. */
      name: "restore-counts",
      to: "service",
      key: "restore",
      method: "GET",
      path: "/v1/restore/{id}/counts",
      body: null,
      answer: z.object({ messages: count, files: count, closed: z.boolean() }),
    },
    {
      /**
       * What putting these rows of the copy back would do: how many messages are
       * missing or damaged, and about how many rows it would write. Only counts,
       * and it changes nothing.
       */
      name: "restore-compare",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/compare",
      body: z.object({ table: z.enum(RESTORED_TABLES), ...rows }),
      answer: z.object({ missing: count, damaged: count, rows: count }),
    },
    {
      /**
       * Closes the chat to everyone until HQ's state arrives at the end. It
       * answers that it isn't closed, and nothing can be put back, when HQ
       * deleted the chat. Places that came back look as the chat did in their
       * copy, so while there are any, a copy of another time is refused: the
       * answer has the time to carry on with, and nothing changed.
       */
      name: "restore-start",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/start",
      body: z.object({
        run: id,
        /** The copy's time, or null to open the chat as it is. */
        restoredTo: at.nullable(),
        /** The highest number of a message in the copy. */
        newest: count,
      }),
      answer: z.object({ closed: z.boolean(), onlyTo: at.optional() }),
    },
    {
      /**
       * Rows of the copy, those of messages by their number. Safe to send again.
       * Once restores have written all they may in a day, it puts nothing back
       * and answers when they may go on.
       */
      name: "restore-rows",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/rows",
      body: z.object({
        run: id,
        table: z.enum(RESTORED_TABLES),
        ...rows,
      }),
      answer: z.object({ added: count, repaired: count, until: at.optional() }),
    },
    {
      /**
       * Everything is back, and the chat stays closed until HQ's state arrives.
       * "asked" waits for the one sent for this run, which may have the version
       * it holds already. "newer" takes the next one HQ sends by itself, for a
       * copy of HQ that can't be asked.
       */
      name: "restore-finish",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/finish",
      body: z.object({ run: id, opensWith: z.enum(["asked", "newer"]) }),
      answer: nothing,
    },
    {
      /**
       * Whether HQ has the chat and could open it again. It's asked before the
       * chat is closed.
       */
      name: "restorable",
      to: "hq",
      key: "restore",
      method: "GET",
      path: "/api/messages/restored/{id}",
      body: null,
      answer: z.object({ known: z.boolean() }),
    },
    {
      /** Asks HQ to send the chat's state, which opens it again. */
      name: "restored",
      to: "hq",
      key: "restore",
      method: "POST",
      path: "/api/messages/restored",
      body: z.object({
        chatId: id,
        /** Null when a chat is only opened as it is, after a restore that stopped. */
        restoredTo: at.nullable(),
        run: id,
      }),
      answer: z.object({ arrived: z.boolean() }),
    },
  ],
});
