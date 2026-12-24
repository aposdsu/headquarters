import { z } from "zod";
import { nothing, part } from "../part.ts";
import { at, device, id, LIMITS } from "../shapes.ts";

/** Pushes, and who has unread messages for the morning email. */
export default part({
  commands: [],
  events: [],
  calls: [
    {
      name: "push",
      to: "hq",
      key: "call",
      method: "POST",
      path: "/api/messages/push",
      body: z.object({
        pushes: z
          .array(
            z.object({
              devices: z.array(device).min(1).max(1_000),
              /** Who wrote or which group, never what was said. */
              title: z.string().max(200),
              body: z.string().max(500),
              chatId: id,
            }),
          )
          .min(1)
          .max(1_000),
      }),
      answer: z.object({
        /** The endpoints of devices that no longer take pushes. */
        gone: z.array(z.string()),
        /** Those of devices HQ had no time left for. */
        untried: z.array(z.string()).optional(),
      }),
    },
    {
      name: "unread",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/unread",
      body: z.object({
        memberIds: z.array(id).min(1).max(LIMITS.membersInACall),
      }),
      /** Only members with unread messages they haven't been emailed about. */
      answer: z.object({
        members: z.array(
          z.object({
            memberId: id,
            /** How many chats have some. */
            chats: z.int().positive(),
            /** Who wrote them, whoever wrote last first. */
            from: z.array(id).min(1),
            /** When the newest was sent, to send back once the email is queued. */
            upTo: at,
          }),
        ),
      }),
    },
    {
      name: "unread-emailed",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/unread/emailed",
      body: z.object({
        members: z
          .array(z.object({ memberId: id, upTo: at }))
          .min(1)
          .max(LIMITS.membersInACall),
      }),
      answer: nothing,
    },
  ],
});
