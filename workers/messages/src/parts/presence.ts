import { whyNot } from "../../../../lib/messages/may.ts";
import { Refused, type Part } from "../part.ts";
import { tellTyping } from "../presence.ts";
import { asked } from "./sending.ts";

/** Typing. Who's online and Seen come from what tabs already say. */
export default {
  name: "presence",
  commands: {
    typing(chapter, { connection, place }) {
      const { person, chat } = asked(chapter.sql, place);
      const why = whyNot(person, chat, "write");
      if (why) throw new Refused(why);
      tellTyping(chapter, connection, place);
    },
  },
} satisfies Part;
