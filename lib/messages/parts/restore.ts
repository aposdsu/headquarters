import { z } from "zod";
import { nothing, part } from "../part.ts";
import { at, id } from "../shapes.ts";

const count = z.int().nonnegative();
/** One row of a table in the copy, by column. The service checks each column itself. */
const row = z.array(z.union([z.string(), z.number(), z.null()])).max(50);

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
      /** Closes the chat to everyone until HQ's state arrives at the end. */
      name: "restore-start",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/start",
      body: z.object({ run: id, restoredTo: at }),
      answer: nothing,
    },
    {
      /** A few hundred rows, safe to send again. */
      name: "restore-rows",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/rows",
      body: z.object({
        run: id,
        table: z.string().min(1).max(50),
        columns: z.array(z.string().min(1).max(50)).min(1).max(50),
        rows: z.array(row).min(1).max(500),
      }),
      answer: z.object({ added: count, repaired: count }),
    },
    {
      /** Forgets which version of the chat it held, so HQ's next state is newer. */
      name: "restore-finish",
      to: "service",
      key: "restore",
      method: "POST",
      path: "/v1/restore/{id}/finish",
      body: z.object({ run: id }),
      answer: nothing,
    },
    {
      /** Asks HQ to send the chat's state, which opens it again. */
      name: "restored",
      to: "hq",
      key: "restore",
      method: "POST",
      path: "/api/messages/restored",
      body: z.object({ chatId: id, restoredTo: at, run: id }),
      answer: z.object({ arrived: z.boolean() }),
    },
  ],
});
