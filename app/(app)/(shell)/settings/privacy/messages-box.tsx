"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { useOnline } from "@/components/use-online";
import { cn, saved } from "@/lib/utils";
import type { PreferenceValue } from "@/server/preferences";
import { saveMessagesPrivacy } from "./actions";

// Settings › You › Privacy: the "Messages" box. Each switch saves when it
// changes, with a line under it that says what it means as it is now.

type Choices = PreferenceValue<"messages">;

const ROWS: {
  name: keyof Choices;
  label: string;
  /** What it means as it is now. */
  says?: { on: string; off: string };
  /** Only computers have what it's about. */
  desktopOnly?: boolean;
}[] = [
  {
    name: "showSeen",
    label: "Show when I've seen a message or I'm typing",
    says: {
      on: "Groups of more than 20 people never show who has seen a message. If you turn this off, you don't see it for other people either.",
      off: "Nobody sees when you've read a message or are typing, and you don't see it for them.",
    },
  },
  {
    name: "showOnline",
    label: "Show when I'm online",
    says: {
      on: "People you can message see a green dot while you have HQ open. If you turn this off, you don't see it for other people either.",
      off: "Nobody sees when you have HQ open, and you don't see it for them.",
    },
  },
  {
    name: "joinEventChats",
    label: "Join an event's chat when I sign up",
    says: {
      on: "You're added when you sign up. You can leave any time.",
      off: "You choose Join chat on each event.",
    },
  },
  {
    name: "showBar",
    label: "Show the Messages bar on every page",
    says: {
      on: "The bar at the bottom right on computers. If you turn it off, the menu stops counting your unread chats too.",
      off: "The menu doesn't count your unread chats either. Open Messages to see them.",
    },
    desktopOnly: true,
  },
];

export function MessagesPrivacy({ start }: { start: Choices }) {
  const [choices, setChoices] = useState(start);
  const [saving, setSaving] = useState(false);
  const online = useOnline();

  async function change(name: keyof Choices, on: boolean) {
    const before = choices;
    const next = { ...choices, [name]: on };
    setChoices(next);
    setSaving(true);
    if (await saved(saveMessagesPrivacy(next))) {
      toast.success("Saved.");
    } else {
      setChoices(before);
      toast.error("Couldn't save. Try again.");
    }
    setSaving(false);
  }

  return (
    <section
      aria-labelledby="messages-privacy"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h3
        id="messages-privacy"
        className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
      >
        Messages
      </h3>
      {ROWS.map(({ name, label, says, desktopOnly }) => {
        const note = `messages-${name}-note`;
        return (
          <div
            key={name}
            className={cn(
              "border-t border-border-muted first-of-type:border-t-0",
              desktopOnly && "hidden lg:block",
            )}
          >
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 px-4 py-3">
              {label}
              <Switch
                aria-describedby={says && note}
                checked={choices[name]}
                disabled={saving || !online}
                onCheckedChange={(next) => void change(name, next)}
              />
            </label>
            {says && (
              <p
                id={note}
                className={cn("px-4 pb-3 text-fg-muted", TYPE.small)}
              >
                {choices[name] ? says.on : says.off}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
