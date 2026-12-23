import { z } from "zod";
import { askedInChat, part } from "../part.ts";
import { messageId } from "../shapes.ts";

let oneEmoji: RegExp | undefined;
/**
 * Whether it's exactly one emoji, so a reaction can't carry words. The pattern
 * is made when it's first needed: a browser too old for it can still load this.
 */
export function isOneEmoji(text: string): boolean {
  oneEmoji ??= new RegExp("^\\p{RGI_Emoji}$", "v");
  return oneEmoji.test(text);
}

export default part({
  commands: [
    /** One each: another replaces it, and null takes it back. */
    z.object({
      type: z.literal("react"),
      ...askedInChat,
      messageId,
      emoji: z
        .string()
        .max(100)
        .refine(isOneEmoji, { error: "a reaction is one emoji", abort: true })
        .nullable(),
    }),
  ],
  events: [],
  calls: [],
});
