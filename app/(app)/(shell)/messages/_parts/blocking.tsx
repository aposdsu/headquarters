import type { ScreenPart } from "../part";
import { BlockFromChat } from "../blocking/settings";
import { blockedOther, unblockPerson } from "../blocking/use-blocked";
import { firstName, isYourself } from "../words";

const youBlocked = (name: string) => `You blocked ${firstName(name)}.`;

/** Blocking someone, from the page of the chat with them and in place of its box. */
export default {
  pageTabs: [
    {
      order: 40,
      name: "Settings",
      has: (chat) =>
        chat.kind === "direct" &&
        chat.first[0] !== undefined &&
        chat.first[0].gone !== "account-deleted" &&
        !isYourself(chat),
      Show: BlockFromChat,
    },
  ],
  // In place of the last message, whoever wrote it.
  rowSays: {
    order: 10,
    says: ({ chat, model }) =>
      blockedOther(model.state, chat)
        ? { words: youBlocked(chat.first[0]!.name) }
        : null,
  },
  insteadOfBox: ({ chat, model, service }) => {
    const memberId = blockedOther(model.state, chat);
    if (!memberId) return null;
    const { name } = chat.first[0]!;
    return {
      words: youBlocked(name),
      action: {
        label: "Unblock",
        choose: () => void unblockPerson(service, memberId, name),
      },
    };
  },
} satisfies ScreenPart;
