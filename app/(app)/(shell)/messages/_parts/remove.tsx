"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { changingOf } from "../changing/model";
import { useMessages } from "../context";
import type { ScreenPart } from "../part";
import { firstName } from "../words";

// Removing someone else's message in a chapter chat, for whoever it lets.

function Question({ message }: { message: MessageView }) {
  const { nameOf } = useMessages();
  const name = firstName(nameOf(message.from, message.chatId));
  return (
    <div className={cn("grid gap-2 pb-1", TYPE.body)}>
      <p>
        {`Everyone sees “Message removed” in its place. ${name} sees that it was removed.`}
      </p>
      <p>
        The audit log records that you did, not what it said. The app keeps it
        out of sight for 14 days in case someone reports it, then erases it.
      </p>
    </div>
  );
}

function Buttons({ message }: { message: MessageView }) {
  const { model, nav } = useMessages();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button variant="invisible" onClick={() => nav.closeSheet()}>
        Cancel
      </Button>
      <Button
        variant="danger"
        busy={busy}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          await changingOf(model).removeTheirs(message);
          nav.closeSheet();
        }}
      >
        Remove message
      </Button>
    </>
  );
}

export default {
  options: ({ chat, message, mine, model, showSheet }) =>
    !mine &&
    model.state.connection.is !== "paused" &&
    may(chat.you, chat, "remove")
      ? [
          {
            // Just above Report.
            order: 85,
            label: "Remove for everyone",
            icon: Trash2,
            danger: true,
            choose: () =>
              showSheet({
                title: "Remove this message?",
                body: <Question message={message} />,
                footer: <Buttons message={message} />,
                footerWeight: "equal" as const,
              }),
          },
        ]
      : [],
} satisfies ScreenPart;
