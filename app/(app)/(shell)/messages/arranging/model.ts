import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { LIMITS, type ChatView } from "@/lib/messages/shapes";
import { now } from "@/server/clock";
import { limitSays } from "../changing/limits";
import type { MessagesModel, Asked } from "../model";
import type { Tools } from "../part";
import { untilTime } from "../words";

// What a member does to a chat on their own list: pin, mute, archive, delete and
// mark unread. The service tells every one of their tabs, this one included, so
// nothing here changes a chat itself.

type Arrange = Extract<
  Asked,
  { type: "pin-chat" | "mute" | "archive" | "delete-chat" | "mark" }
>;
type Until = ChatView["you"]["mutedUntil"];

const DIDNT_SAVE = "Couldn't save your change. Try again.";

/** Whether it was done. When it wasn't, a toast says so. */
async function ask(model: MessagesModel, command: Arrange): Promise<boolean> {
  if (model.state.connection.is !== "open") {
    toast.error(
      "You're offline, so that didn't save. Try again once you're back.",
    );
    return false;
  }
  const answer = await model.ask(command);
  if (answer?.type === "done") return true;
  toast.error(
    answer?.type === "refused" && answer.why === "pinned-chats-full"
      ? `You can pin up to ${LIMITS.pinnedChats}. Unpin one first.`
      : (limitSays(answer, model.timeZone) ?? DIDNT_SAVE),
  );
  return false;
}

export async function pin(
  { model }: Pick<Tools, "model">,
  { chatId }: ChatView,
  pinned: boolean,
) {
  if (await ask(model, { type: "pin-chat", chatId, pinned }))
    toast.success(pinned ? "Pinned to the top of your list." : "Unpinned.");
}

export async function mute(
  { model }: Pick<Tools, "model">,
  { chatId }: ChatView,
  until: NonNullable<Until>,
  mentions: boolean,
  timeZone: string,
) {
  if (!(await ask(model, { type: "mute", chatId, until, mentions }))) return;
  toast.success(
    until === "for-good"
      ? "Muted."
      : `Muted until ${untilTime(until, now().getTime(), timeZone)}.`,
  );
}

export async function unmute(
  { model }: Pick<Tools, "model">,
  { chatId, you: { mutedUntil, mentionsThrough } }: ChatView,
) {
  const to = (until: Until, mentions: boolean) =>
    ask(model, { type: "mute", chatId, until, mentions });
  if (!(await to(null, true))) return;
  toast.success(
    "Unmuted.",
    withUndo(() => void to(mutedUntil, mentionsThrough)),
  );
}

/** Goes back to the list from a chat that has just left it. */
function leave({ nav }: Pick<Tools, "nav">, chatId: string) {
  if (nav.view.chatId === chatId) nav.go({ chatId: null, about: false });
}

export async function archive(
  tools: Pick<Tools, "model" | "nav">,
  { chatId, you }: ChatView,
) {
  const { model } = tools;
  if (!(await ask(model, { type: "archive", chatId, archived: true }))) return;
  leave(tools, chatId);
  toast.success(
    you.mutedUntil === null
      ? "Archived until someone writes."
      : "Archived. It stays there while it's muted.",
    withUndo(async () => {
      const back = await ask(model, {
        type: "archive",
        chatId,
        archived: false,
      });
      // Archiving unpinned it.
      if (back && you.pinnedAt !== null)
        await ask(model, { type: "pin-chat", chatId, pinned: true });
    }),
  );
}

export async function unarchive(
  { model }: Pick<Tools, "model">,
  { chatId }: ChatView,
) {
  const to = (archived: boolean) =>
    ask(model, { type: "archive", chatId, archived });
  if (await to(false))
    toast.success(
      "Back in your list.",
      withUndo(() => void to(true)),
    );
}

export async function deleteChat(
  tools: Pick<Tools, "model" | "nav">,
  { chatId }: ChatView,
): Promise<void> {
  const { model } = tools;
  if (!(await ask(model, { type: "delete-chat", chatId }))) return;
  model.setDraft(chatId, "");
  leave(tools, chatId);
  toast.success("Chat deleted for you.");
}

export const mark = (
  { model }: Pick<Tools, "model">,
  { chatId, movedAt }: ChatView,
  unread: boolean,
) =>
  void ask(model, { type: "mark", chatIds: [chatId], unread, upTo: movedAt });

/** Marks everything read but what's archived, also what the list hasn't loaded. */
export async function markAllRead({ model }: Pick<Tools, "model">) {
  const chats: ChatView[] = [];
  for (let more = true; more;) {
    const after = chats.at(-1)?.chatId;
    const page = await model.ask({
      type: "list",
      only: "unread",
      ...(after && { after }),
    });
    if (page?.type !== "list") return void toast.error(DIDNT_SAVE);
    chats.push(...page.chats);
    more = page.more && page.chats.length > 0;
  }
  if (chats.length === 0) return;
  const ids = chats.map((chat) => chat.chatId);
  // By the service's clock: what comes in from here on stays unread.
  const upTo = Math.max(...chats.map((chat) => chat.movedAt));
  const all = async (unread: boolean) => {
    for (let i = 0; i < ids.length; i += LIMITS.chatsMarked) {
      const chatIds = ids.slice(i, i + LIMITS.chatsMarked);
      if (!(await ask(model, { type: "mark", chatIds, unread, upTo })))
        return false;
    }
    return true;
  };
  if (!(await all(false))) return;
  model.show({ only: undefined });
  toast.success(
    "All marked as read.",
    withUndo(() => void all(true)),
  );
}
