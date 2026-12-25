import { X } from "lucide-react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { isOnly } from "@/lib/messages/addresses";
import type { MessageView } from "@/lib/messages/shapes";
import { OFFLINE } from "../changing/model";
import { LinkAboveBox } from "../link-cards/above-box";
import { LinkInChat, linkOf } from "../link-cards/card";
import { sent, shownWith } from "../link-cards/writing";
import type { MessagesModel } from "../model";
import type { ScreenPart } from "../part";

/** Whether its link is all it says, so its card says it instead. */
function isAlone(message: MessageView): boolean {
  const card = linkOf(message);
  return card !== null && isOnly(message.text, card.address);
}

/** Takes the card off for everyone, or puts it back. Answers whether it's done. */
async function setRemoved(
  model: MessagesModel,
  { chatId, id }: MessageView,
  removed: boolean,
): Promise<boolean> {
  const isOpen = model.state.connection.is === "open";
  const answer = isOpen
    ? await model.ask({ type: "remove-card", chatId, messageId: id, removed })
    : null;
  if (answer?.type === "done") return true;
  const failed = removed
    ? "Couldn't remove the preview. Try again."
    : "Couldn't bring back the preview. Try again.";
  toast.error(isOpen ? failed : OFFLINE);
  return false;
}

/** The card of the first link in a message. */
export default {
  holds: [
    {
      order: 40,
      place: "instead",
      has: isAlone,
      Show: LinkInChat,
    },
    {
      order: 40,
      place: "under",
      has: (message) => linkOf(message) !== null && !isAlone(message),
      Show: LinkInChat,
    },
  ],
  says: (message) => (isAlone(message) ? linkOf(message)!.title : null),
  AboveBox: LinkAboveBox,
  sendsWith: ({ chat, text, model }) =>
    shownWith(model.state, chat.chatId, text)?.card ? { card: true } : null,
  afterSend: ({ chat, model }) => sent(model, chat.chatId),
  options: ({ message, mine, model }) =>
    mine && linkOf(message) && model.state.connection.is !== "paused"
      ? [
          {
            // After Copy.
            order: 35,
            label: "Remove preview",
            icon: X,
            choose: async () => {
              if (await setRemoved(model, message, true))
                toast.success(
                  "Preview removed for everyone.",
                  withUndo(() => void setRemoved(model, message, false)),
                );
            },
          },
        ]
      : [],
} satisfies ScreenPart;
