import {
  createEmojiDataCache,
  defaultEmojiDataResolver,
  type EmojiDataResolver,
} from "frimousse";
import { plainEmoji } from "@/lib/messages/plain-emoji";

/** HQ's own copy of the emoji and their names. Its folder is the list's version. */
export const LIST = "/emoji/16.0.3";

// The picker keeps the whole list in localStorage, which drafts need the room
// in. The browser keeps the files anyway.
const copy = createEmojiDataCache({ name: `frimousse/data/${LIST}` });

/** Every emoji this device can draw. */
export const loadEmoji: EmojiDataResolver = async (locale, options) => {
  const list = await defaultEmojiDataResolver(locale, options);
  copy.clear();
  return {
    ...list,
    emojis: list.emojis
      // The skin tones by themselves, which the picker counts but never shows.
      .filter((one) => list.categories.some((it) => it.index === one.category))
      .map((one) => ({ ...one, emoji: plainEmoji(one.emoji) })),
  };
};
