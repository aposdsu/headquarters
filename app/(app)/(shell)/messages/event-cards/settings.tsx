"use client";

import { CalendarDays, LogOut } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import { row } from "../people/list";
import { useChange } from "../people/use-change";

// An event's chat, on its own page: the event it's for, and leaving. Nobody
// edits it or adds people, because it goes by the event.

/** At the top of its page, whichever tab is open. */
export function ViewEvent({
  event,
}: {
  event: NonNullable<ChatView["event"]>;
}) {
  return (
    <Link
      href={
        event.kind === "event"
          ? `/events/${event.id}`
          : `/events/series/${event.id}`
      }
      // A repeating event's address only leads to one of its dates.
      prefetch={false}
      className={row}
    >
      <CalendarDays aria-hidden className="size-5 shrink-0" />
      View event
    </Link>
  );
}

export function EventChatSettings({ chat }: { chat: ChatView }) {
  const { showSheet } = useMessages();
  const { chatId, event } = chat;
  return (
    <div className="pt-2 [&_svg]:size-5 [&_svg]:shrink-0">
      <button
        type="button"
        className={cn(row, "text-danger-fg")}
        onClick={() =>
          showSheet({ Whole: () => <LeaveEventChat chatId={chatId} /> })
        }
      >
        <LogOut aria-hidden />
        Leave chat
      </button>
      {event && (
        <p className={cn("px-4 py-2 text-fg-muted", TYPE.small)}>
          A week after the event, this chat moves to Archived on its own, unless
          you pinned it.
        </p>
      )}
    </div>
  );
}

function LeaveEventChat({ chatId }: { chatId: string }) {
  const { nav, service } = useMessages();
  const { save, saving } = useChange();
  return (
    <DialogContent
      title="Leave this event's chat?"
      description="You stop getting its messages, and it goes from your list. You stay signed up for the event. You can join the chat again from the event's page."
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            busy={saving}
            onClick={async () => {
              const done = await save(
                () => service?.leaveGroup(chatId),
                // Placeholder copy, not yet worded by the designer.
                "Couldn't leave the chat. Try again.",
              );
              if (!done) return;
              nav.go({ chatId: null, about: false }, { replace: true });
              toast.success("You left the chat.");
            }}
          >
            Leave chat
          </Button>
        </>
      }
    />
  );
}
