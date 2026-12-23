import { z } from "zod";
import { nothing, part } from "../part.ts";

/** Erasing an account or a chat, and how much room files take. */
export default part({
  commands: [],
  events: [],
  calls: [
    {
      name: "delete-member",
      to: "service",
      key: "call",
      method: "DELETE",
      path: "/v1/members/{id}",
      body: null,
      /** False while there's more to erase: call again until it's done. */
      answer: z.object({ done: z.boolean() }),
    },
    {
      name: "delete-chat",
      to: "service",
      key: "call",
      method: "DELETE",
      path: "/v1/chats/{id}",
      body: null,
      answer: nothing,
    },
    {
      name: "files-total",
      to: "service",
      key: "call",
      method: "GET",
      path: "/v1/files/total",
      body: null,
      answer: z.object({ bytes: z.int().nonnegative() }),
    },
  ],
});
