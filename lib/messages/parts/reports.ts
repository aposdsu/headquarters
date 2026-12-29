import { z } from "zod";
import { nothing, part } from "../part.ts";
import {
  at,
  fileAddresses,
  fileName,
  fileType,
  id,
  messageId,
} from "../shapes.ts";

/** One message as a report keeps it. It never says who voted in a poll. */
export const reportedMessage = z.object({
  id: messageId,
  from: id,
  at,
  text: z.string(),
  /** What it said before each edit, oldest first. */
  earlier: z.array(z.object({ text: z.string(), until: at })),
  gone: z.enum(["deleted", "removed"]).nullable(),
  eventId: id.nullable(),
  /** A poll's options; its question is the text. */
  poll: z.object({ options: z.array(z.string()) }).nullable(),
  files: z.array(
    z.object({
      id,
      name: fileName,
      type: fileType,
      size: z.int().nonnegative(),
    }),
  ),
});
export type ReportedMessage = z.infer<typeof reportedMessage>;

/** Reports: HQ's calls about a chat, and the files the service keeps for one. */
export default part({
  commands: [],
  events: [],
  calls: [
    {
      /** A copy of a message and up to 10 before it, only what the reporter could see. */
      name: "report",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/chats/{id}/report",
      body: z.object({
        reportId: id,
        /** Null for a report about the group itself. */
        messageId: messageId.nullable(),
        reporterId: id,
        /**
         * The group's photo as the report shows it, which HQ knows the reporter
         * saw, so it's copied though they've left. Null for a message.
         */
        photoId: id.nullable().default(null),
        /**
         * For each message the reporter's screen showed, the edit time it
         * showed (null when it showed it unedited). The copy holds that wording,
         * not an edit made after. A message that isn't listed is copied as it is.
         */
        seenEdits: z
          .record(messageId, z.number().int().nullable())
          .refine((seen) => Object.keys(seen).length <= 11)
          .default({}),
      }),
      /** Oldest first. `found` is false when the reporter can't see the message. */
      answer: z.object({
        found: z.boolean(),
        messages: z.array(reportedMessage).max(11),
      }),
    },
    {
      name: "remove-reported",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/chats/{id}/remove",
      body: z.object({ reportId: id, messageId }),
      /**
       * False when it was already deleted or removed. The report it was removed
       * for is answered true again, in case HQ never got the first answer.
       */
      answer: z.object({ removed: z.boolean() }),
    },
    {
      name: "report-links",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/reports/{id}/links",
      body: z.object({ fileIds: z.array(id).min(1).max(200) }),
      answer: z.object({
        files: z.array(z.object({ id, addresses: fileAddresses.nullable() })),
      }),
    },
    {
      name: "delete-report",
      to: "service",
      key: "call",
      method: "DELETE",
      path: "/v1/reports/{id}",
      body: null,
      answer: nothing,
    },
    {
      /** Which reports have copies of files. */
      name: "reports",
      to: "service",
      key: "call",
      method: "GET",
      path: "/v1/reports",
      body: null,
      answer: z.object({ reportIds: z.array(id) }),
    },
  ],
});
