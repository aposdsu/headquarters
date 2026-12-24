import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Mail,
  MailOpen,
  Pin,
  Trash2,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { archive, mark, pin, unarchive, unmute } from "../arranging/model";
import { deleteSheet, MuteSheet } from "../arranging/sheets";
import { useTools } from "../context";
import type { ScreenPart } from "../part";
import { row } from "../people/list";

const tab = "[&_svg]:size-5 [&_svg]:shrink-0";

function PinRow({ chat }: { chat: ChatView }) {
  const tools = useTools();
  return (
    <div className={cn("pt-2", tab)}>
      <label className={row}>
        <Pin aria-hidden />
        <span className="min-w-0 flex-1">
          Pin to the top of your list
          <span className={cn("block text-fg-muted", TYPE.small)}>
            Only you see this.
          </span>
        </span>
        <Switch
          checked={chat.you.pinnedAt !== null}
          onCheckedChange={(on) => void pin(tools, chat, on)}
        />
      </label>
    </div>
  );
}

function ArchiveAndDelete({ chat }: { chat: ChatView }) {
  const tools = useTools();
  const { archived } = chat.you;
  const Icon = archived ? ArchiveRestore : Archive;
  return (
    <div className={tab}>
      <button
        type="button"
        className={row}
        onClick={() => void (archived ? unarchive : archive)(tools, chat)}
      >
        <Icon aria-hidden />
        {archived ? "Unarchive" : "Archive"}
      </button>
      <button
        type="button"
        className={cn(row, "text-danger-fg")}
        onClick={() => tools.showSheet(deleteSheet(chat))}
      >
        <Trash2 aria-hidden />
        Delete chat
      </button>
    </div>
  );
}

/** What a member does to a chat on their own list. Nobody else can tell. */
export default {
  rowActions({ chat, ...tools }) {
    const { unread, markedUnread, pinnedAt, mutedUntil, archived } = chat.you;
    const isNew = unread > 0 || markedUnread;
    const muted = mutedUntil !== null;
    return [
      {
        order: 10,
        label: isNew ? "Mark as read" : "Mark as unread",
        icon: isNew ? MailOpen : Mail,
        swipe: {
          to: "right",
          label: isNew ? "Read" : "Unread",
          atOnce: true,
        },
        choose: () => mark(tools, chat, !isNew),
      },
      {
        order: 20,
        label: pinnedAt === null ? "Pin to the top" : "Unpin from the top",
        icon: Pin,
        swipe: { to: "right", label: pinnedAt === null ? "Pin" : "Unpin" },
        choose: () => void pin(tools, chat, pinnedAt === null),
      },
      {
        order: 30,
        label: muted ? "Unmute" : "Mute",
        icon: muted ? Bell : BellOff,
        swipe: { to: "left", label: muted ? "Unmute" : "Mute" },
        asks: !muted,
        choose: () =>
          muted
            ? void unmute(tools, chat)
            : tools.showSheet({
                Whole: () => <MuteSheet chatId={chat.chatId} />,
              }),
      },
      {
        order: 40,
        label: archived ? "Unarchive" : "Archive",
        icon: archived ? ArchiveRestore : Archive,
        swipe: {
          to: "left",
          label: archived ? "Unarchive" : "Archive",
          atOnce: true,
        },
        choose: () => void (archived ? unarchive : archive)(tools, chat),
      },
      {
        order: 90,
        label: "Delete chat",
        icon: Trash2,
        danger: true,
        asks: true,
        choose: () => tools.showSheet(deleteSheet(chat)),
      },
    ];
  },
  pageActions: ({ chat, showSheet }) => [
    {
      order: 20,
      label: chat.you.mutedUntil === null ? "Mute" : "Muted",
      icon: BellOff,
      choose: () =>
        showSheet({ Whole: () => <MuteSheet chatId={chat.chatId} /> }),
    },
  ],
  pageTabs: [
    { order: 25, name: "Settings", Show: PinRow },
    { order: 90, name: "Settings", Show: ArchiveAndDelete },
  ],
} satisfies ScreenPart;
