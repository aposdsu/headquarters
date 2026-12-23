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

const MB = 1024 * 1024;
const address = z.string().max(4_000);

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
              size: z
                .int()
                .positive()
                .max(5 * MB),
              width: z.int().positive().max(20_000),
              height: z.int().positive().max(20_000),
              /** The small copy's own size and type. */
              small: z.object({
                type: z.enum(PHOTO_TYPES),
                size: z.int().positive().max(MB),
              }),
            }),
            z.object({
              kind: z.literal("file"),
              id,
              name: fileName,
              type: z.enum(DOCUMENT_TYPES),
              size: z
                .int()
                .positive()
                .max(10 * MB),
            }),
          ]),
        )
        .min(1)
        .max(LIMITS.files),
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
