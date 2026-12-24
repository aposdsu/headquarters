"use client";

import { CircleAlert, FileText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { closedSays } from "../closed";
import { useMessages, useModel, useParts, useTools } from "../context";
import type { Box } from "../part";
import { clockTime } from "../words";
import { previewOf } from "./known";
import { filesOf, waitingIn, type Waiting } from "./waiting";

// Photos and files above the box, on their way, and dropping or pasting them.

/** "1 photo didn't upload." */
function failedSays(items: readonly Waiting[]): string | null {
  const failed = items.filter((item) => item.state === "failed");
  if (failed.length === 0) return null;
  const photos = failed.filter((item) => item.kind === "photo").length;
  // Placeholder copy, not yet worded by the designer: only one photo's is.
  const what =
    photos === failed.length
      ? photos === 1
        ? "photo"
        : "photos"
      : photos === 0 && failed.length === 1
        ? "file"
        : "files";
  return `${failed.length} ${what} didn't upload.`;
}

export function FilesAboveBox({ chat, box }: { chat: ChatView; box: Box }) {
  const { model, timeZone } = useMessages();
  const { chatId } = chat;
  const { items, says, refused } = useModel((state) =>
    waitingIn(state, chatId),
  );
  const files = filesOf(model);
  const more = refused?.until
    ? ` You can send more after ${clockTime(refused.until, timeZone)}.`
    : "";
  const lines = [
    refused?.why === "space-full" &&
      "Photos and files are off for now because HQ's space for them is full. You can still send text.",
    refused?.why === "files-day-limit" &&
      `You've reached today's limit for photos and files.${more}`,
    says,
    failedSays(items),
  ].filter(Boolean);
  return (
    <>
      {items.length > 0 && (
        <ul
          aria-label="Waiting to be sent"
          className="flex touch-pan-x touch-pinch-zoom gap-2 overflow-x-auto px-4 pt-2.5 pb-0.5"
        >
          {items.map((item) => (
            <Tile
              key={item.key}
              item={item}
              onRemove={() => {
                files.remove(chatId, item.key);
                box.focus();
              }}
              onAgain={() => void files.again(chatId, item.key)}
            />
          ))}
        </ul>
      )}
      {lines.length > 0 && (
        <p
          role="alert"
          className={cn(
            "flex items-start gap-1.5 px-4 pt-1.5 text-danger-fg",
            TYPE.body,
          )}
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{lines.join(" ")}</span>
        </p>
      )}
    </>
  );
}

function Tile({
  item: { id, kind, name, state, part },
  onRemove,
  onAgain,
}: {
  item: Waiting;
  onRemove: () => void;
  onAgain: () => void;
}) {
  const preview = kind === "photo" ? previewOf(id) : undefined;
  const isGoing = state === "making" || state === "uploading";
  const tile = useRef<HTMLLIElement>(null);
  return (
    <li
      ref={tile}
      tabIndex={-1}
      className={cn(
        "relative flex h-16 shrink-0 items-center overflow-hidden rounded-[0.625rem] bg-control-hover text-sm focus-inside",
        kind === "photo"
          ? "w-16"
          : "max-w-[min(15.625rem,100%)] gap-2 pr-10 pl-3",
        // Its name goes above "Try again".
        kind === "file" && state === "failed" && "pb-6",
      )}
    >
      {kind === "file" ? (
        <>
          <FileText aria-hidden className="size-5 shrink-0" />
          <span className="truncate">{name}</span>
        </>
      ) : (
        preview && (
          // eslint-disable-next-line @next/next/no-img-element -- this page's own copy
          <img src={preview} alt="" className="size-full object-cover" />
        )
      )}
      {isGoing && (
        <span
          role="progressbar"
          aria-label={`Uploading ${name}`}
          aria-valuenow={Math.round(part * 100)}
          className="absolute inset-x-0 bottom-0 h-1 bg-canvas/60"
        >
          <span
            style={{ width: `${part * 100}%` }}
            className="block h-full bg-accent-emphasis motion-safe:transition-[width]"
          />
        </span>
      )}
      {state === "failed" && (
        <button
          type="button"
          onClick={() => {
            // This button goes, and the keyboard mustn't go with it.
            tile.current?.focus();
            onAgain();
          }}
          className="absolute inset-x-0 bottom-0 h-6 bg-button-danger text-center text-[0.6875rem] font-semibold text-white focus-inside focus-visible:outline-white"
        >
          Try again
        </button>
      )}
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
        className="absolute top-1 right-1 flex size-6.5 items-center justify-center rounded-full bg-fg-default text-canvas before:absolute before:-inset-y-1 before:-right-1 before:-left-3.5"
      >
        <X aria-hidden className="size-3.5" strokeWidth={3} />
      </button>
    </li>
  );
}

const holdsFiles = (data: DataTransfer | null) =>
  data?.types.includes("Files") ?? false;

/** Dropping files onto the chat, or pasting them. It's drawn over the messages only while they're held there. */
export function DropOnChat({ chat }: { chat: ChatView }) {
  const { model, timeZone } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const { chatId } = chat;
  const connection = useModel((state) => state.connection);
  const mayAdd =
    may(chat.you, chat, "add") &&
    closedSays(chat, connection, timeZone) === null &&
    !parts.some(
      (part) =>
        part.takesBox?.({ chat, ...tools }) ??
        part.insteadOfBox?.({ chat, ...tools }),
    );
  const here = useRef<HTMLDivElement>(null);
  const [isOver, setIsOver] = useState(false);

  useEffect(() => {
    // What holds the messages and the box under them.
    const pane = here.current!.parentElement!.parentElement!;
    const files = filesOf(model);
    /** How many things in the pane it's over: it enters one before it leaves another. */
    let over = 0;
    const leave = () => {
      over = 0;
      setIsOver(false);
    };
    const stop = new AbortController();
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      run: (e: HTMLElementEventMap[K]) => void,
    ) => pane.addEventListener(type, run, { signal: stop.signal });
    on("dragenter", (e) => {
      if (!mayAdd || !holdsFiles(e.dataTransfer)) return;
      over++;
      setIsOver(true);
    });
    on("dragover", (e) => {
      if (!holdsFiles(e.dataTransfer)) return;
      // Or the browser would open the file in this page's place, also while
      // none can be added.
      e.preventDefault();
      if (!mayAdd) e.dataTransfer!.dropEffect = "none";
    });
    on("dragleave", (e) => {
      if (holdsFiles(e.dataTransfer) && --over <= 0) leave();
    });
    on("drop", (e) => {
      leave();
      if (!holdsFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (mayAdd) void files.add(chatId, [...e.dataTransfer!.files]);
    });
    on("paste", (e) => {
      if (!mayAdd) return;
      const pasted = [...(e.clipboardData?.files ?? [])];
      // A spreadsheet's cells come as words and as a picture of them.
      if (pasted.length === 0 || e.clipboardData!.getData("text/plain")) return;
      e.preventDefault();
      void files.add(chatId, pasted);
    });
    return () => {
      leave();
      stop.abort();
    };
  }, [mayAdd, model, chatId]);

  return (
    <div
      ref={here}
      className={cn(
        "pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-[0.875rem] border-2 border-dashed border-accent-emphasis bg-accent-muted font-semibold",
        !isOver && "hidden",
      )}
    >
      {isOver && "Drop to add to your message"}
    </div>
  );
}
