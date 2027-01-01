"use client";

import { useState } from "react";
import { toast } from "sonner";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import {
  prepare,
  readDevice,
  subscribe,
} from "../../settings/notifications/device";
import { useMessages, useModel } from "../context";
import type { MessagesModel } from "../model";
import type { MessagesService } from "../service";
import { TextButton } from "../states";
import { chatName, firstName, isYourself } from "../words";

// After a member's first message ever: whether to turn on push on this device.

const KEPT = "push-question";
type Question = {
  chatId: string;
  /** Safari wants the browser's own question straight from the press, so what it takes is ready before. */
  ready: ReturnType<typeof prepare>;
};
const looked = new WeakSet<MessagesModel>();

/** Asks, on a device that can get push and doesn't yet. Once, ever. */
export async function askOnce(
  model: MessagesModel,
  service: MessagesService | null,
  chatId: string,
) {
  if (!service?.push || looked.has(model)) return;
  looked.add(model);
  const { setup, asked } = service.push;
  const state = await readDevice(setup.endpoints, setup.stopped).catch(
    () => null,
  );
  if (state !== "off") return;
  const ready = prepare();
  // The press tries again, and says so if that fails too.
  ready.catch(() => {});
  model.keep(KEPT, { chatId, ready } satisfies Question);
  asked();
}

export function PushQuestion({ chat }: { chat: ChatView }) {
  const { model, service } = useMessages();
  const question = useModel(
    (state) => state.kept[KEPT] as Question | null | undefined,
  );
  const [busy, setBusy] = useState(false);
  const setup = service?.push?.setup;
  if (!setup || question?.chatId !== chat.chatId || isYourself(chat))
    return null;
  const done = () => model.keep(KEPT, null);

  async function turnOn({ ready }: Question, publicKey: string) {
    const answer = await Notification.requestPermission();
    // Closed without an answer: the question stays.
    if (answer === "default") return true;
    if (answer === "granted") {
      if (!(await subscribe(publicKey, await ready.catch(prepare))))
        return false;
      toast.success("Push is on for this device.");
    }
    done();
    return true;
  }

  const who =
    chat.kind === "direct" ? `${firstName(chatName(chat))} answers` : null;
  return (
    <div
      role="status"
      className={cn("flex flex-wrap items-center gap-x-3 px-4 pt-2", TYPE.body)}
    >
      <span className="min-w-0 flex-1 basis-48">
        {`Get a notification when ${who ?? "someone answers"}?`}
      </span>
      <TextButton
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          const worked = await turnOn(question, setup.publicKey).catch(
            () => false,
          );
          setBusy(false);
          if (!worked) toast.error("Couldn't save. Try again.");
        }}
      >
        Turn on
      </TextButton>
      <TextButton
        onClick={() => {
          done();
          toast.info("You can turn them on in Message settings.");
        }}
      >
        Not now
      </TextButton>
    </div>
  );
}
