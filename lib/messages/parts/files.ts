import { z } from "zod";
import { asked, askedInChat, part } from "../part.ts";
import {
  at,
  DOCUMENT_TYPES,
  fileAddresses,
  fileName,
  id,
  LIMITS,
  PHOTO_TYPES,
} from "../shapes.ts";

const address = z.string().max(4_000);
/**
 * A place that was asked for before and whose upload failed. An address is good
 * for one try, so trying again asks for a new place, which takes the old one's
 * and counts against the day's limit again only after a few tries. No two files
 * name the same one.
 */
const insteadOf = id.optional();

/** Photos and files. They pass through the service's own address, never the connection. */
export default part({
  commands: [
    /** Asks where to send these files, which are then named by id in a message. */
    z.object({
      type: z.literal("attach"),
      ...askedInChat,
      files: z
        .array(
          z.discriminatedUnion("kind", [
            z.object({
              kind: z.literal("photo"),
              id,
              name: fileName,
              type: z.enum(PHOTO_TYPES),
              size: z.int().positive().max(LIMITS.photoBytes),
              width: z.int().positive().max(20_000),
              height: z.int().positive().max(20_000),
              /** The small copy's own size and type. */
              small: z.object({
                type: z.enum(PHOTO_TYPES),
                size: z.int().positive().max(LIMITS.smallPhotoBytes),
              }),
              insteadOf,
            }),
            z.object({
              kind: z.literal("file"),
              id,
              name: fileName,
              type: z.enum(DOCUMENT_TYPES),
              size: z.int().positive().max(LIMITS.fileBytes),
              insteadOf,
            }),
          ]),
        )
        .min(1)
        .max(LIMITS.files)
        .refine(
          (files) =>
            new Set(files.map((file) => file.id)).size === files.length,
          { error: "each file has its own id" },
        )
        .refine(
          (files) => {
            const failed = files.flatMap((file) => file.insteadOf ?? []);
            return new Set(failed).size === failed.length;
          },
          { error: "each file takes a failed one's place of its own" },
        ),
      /**
       * It's one photo, for the chat itself. HQ then says which one it is, so
       * whoever may edit the chat asks for it, and it goes in no message.
       */
      chatPhoto: z.literal(true).optional(),
    }),
    /** Asks for new addresses for files whose old ones have ended. */
    z.object({
      type: z.literal("links"),
      ...askedInChat,
      fileIds: z.array(id).min(1).max(100),
    }),
  ],
  events: [
    z.object({
      type: z.literal("attached"),
      ...asked,
      files: z.array(
        z.object({
          id,
          put: address,
          /** Where a photo's small copy goes. */
          putSmall: address.nullable(),
          until: at,
        }),
      ),
    }),
    z.object({
      type: z.literal("links"),
      ...asked,
      files: z.array(z.object({ id, addresses: fileAddresses.nullable() })),
    }),
  ],
  calls: [],
});
