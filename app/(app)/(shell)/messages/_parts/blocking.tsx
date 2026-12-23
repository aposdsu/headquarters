import type { ScreenPart } from "../part";
import { BlockFromChat } from "../blocking/settings";
import { blockedOther, unblockPerson } from "../blocking/use-blocked";
import { firstName } from "../words";

/** Blocking someone, from the page of the chat with them and in place of its box. */
export default {
  pageTabs: [
    {
      order: 40,
      name: "Settings",
      has: ({ kind, first: [other] }) =>
        kind === "direct" &&
        other !== undefined &&
        other.gone !== "account-deleted",
      Show: BlockFromChat,
    },
  ],
  insteadOfBox: ({ chat, model, service }) => {
    const memberId = blockedOther(model.state, chat);
    if (!memberId) return null;
    const { name } = chat.first[0]!;
    return {
      words: `You blocked ${firstName(name)}.`,
      action: {
        label: "Unblock",
        choose: () => void unblockPerson(service, memberId, name),
      },
    };
  },
} satisfies ScreenPart;
