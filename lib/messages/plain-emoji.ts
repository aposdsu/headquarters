/**
 * An emoji as people write it. The picker's list ends some with a mark that
 * asks for the picture, which they have without it. With it they aren't one
 * emoji to the messages service, and 👍 would count apart from the other 👍.
 */
export const plainEmoji = (emoji: string) =>
  emoji.replace(/^(\p{Emoji_Presentation})\uFE0F$/u, "$1");
