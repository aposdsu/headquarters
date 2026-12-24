"use client";

import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "@/components/ui/avatar";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import { ChatPhoto } from "../chat-photo";
import type { MessagesModel } from "../model";
import type { Changed } from "../service";
import { TextButton } from "../states";
import { clockTime } from "../words";
import { make, type Made } from "./choose";
import { PHOTOS, pick } from "./pick";
import { askForPlaces, upload } from "./upload";

// A group's photo, in "Edit group".

type Sent =
  { ok: true; id: string | null | undefined } | (Changed & { ok: false });

/** The photo as it's being changed: a new one, null for none, undefined as it was. */
export function useGroupPhoto(chatId: string) {
  const { timeZone } = useMessages();
  const [change, setChange] = useState<{
    made: Made;
    preview: string;
  } | null>();
  const [problem, setProblem] = useState<string | null>(null);
  const preview = change?.preview;
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  return {
    change,
    problem,
    choose: () =>
      pick(
        PHOTOS,
        async ([file]: File[]) => {
          if (!file) return;
          const made = await make({ kind: "photo", file });
          if ("says" in made) return setProblem(made.says);
          setProblem(null);
          setChange({ made, preview: URL.createObjectURL(made.small!.blob) });
        },
        { many: false },
      ),
    remove() {
      setProblem(null);
      setChange(null);
    },
    /** Uploads it and answers its id, which HQ is told next. */
    async send(model: MessagesModel): Promise<Sent> {
      if (!change) return { ok: true, id: change };
      const id = crypto.randomUUID();
      const { made } = change;
      const answer = await askForPlaces(model, chatId, [{ id, made }], true);
      const place = answer.ok && answer.places.get(id);
      if (!place) {
        const { why, until } = answer.ok
          ? { why: null }
          : { until: undefined, ...answer };
        const words =
          why === "space-full"
            ? // Placeholder copy, not yet worded by the designer: a chat's own line says more.
              "Photos and files are off for now because HQ's space for them is full."
            : why === "files-day-limit" && until
              ? `You've reached today's limit for photos and files. You can send more after ${clockTime(until, timeZone)}.`
              : null;
        return { ok: false, words };
      }
      try {
        await upload(model, made, place, new AbortController());
      } catch {
        return { ok: false, words: null };
      }
      return { ok: true, id };
    },
  };
}

export function GroupPhoto({
  chat,
  photo: { change, problem, choose, remove },
}: {
  chat: ChatView;
  photo: ReturnType<typeof useGroupPhoto>;
}) {
  const labelId = useId();
  const has = change === undefined ? chat.photo !== null : change !== null;
  return (
    <div role="group" aria-labelledby={labelId}>
      <p id={labelId} className={cn("pb-1.5 font-semibold", TYPE.body)}>
        Photo
      </p>
      <div className="flex flex-wrap items-center gap-3.5">
        {change ? (
          <MemberAvatar initials="" size={64} photoUrl={change.preview} />
        ) : (
          <ChatPhoto
            chat={change === null ? { ...chat, photo: null } : chat}
            size="edit"
          />
        )}
        <Button onClick={choose}>Choose a photo</Button>
        {has && <TextButton onClick={remove}>Remove</TextButton>}
      </div>
      {problem && (
        <p role="alert" className={cn("pt-1.5 text-danger-fg", TYPE.small)}>
          {problem}
        </p>
      )}
      <p className={cn("pt-1.5 text-fg-muted", TYPE.small)}>
        Without one, it shows the first two people in the group.
      </p>
    </div>
  );
}
