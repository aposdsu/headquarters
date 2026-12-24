"use client";

import { ImageOff } from "lucide-react";
import { useState, type ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { filesOf } from "@/lib/messages/media-items";
import type { ChatView, FileView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { now } from "@/server/clock";
import { useMessages, useTools } from "../context";
import { WENT_TO } from "../message";
import { freshAddresses, saveToDevice, useAddresses } from "./addresses";
import { detailOf } from "./choose";
import { forget, previewOf } from "./known";
import { fileTile, InFileTile, sayUnchecked } from "./tile";
import { Viewer } from "./viewer";
import { NO_LONGER, NOT_LOADED } from "./words";

// The photos and files a message holds, in the chat.

export const isPhoto = (file: FileView) => file.kind === "photo";
export const isFile = (file: FileView) => file.kind === "file";

/** Tiles before the rest are only counted. */
const TILES = 4;

type Shown = { chat: ChatView; message: MessageView };

export function PhotosInChat({ message }: Shown) {
  const { showSheet } = useTools();
  const { nameOf } = useMessages();
  const photos = message.files.filter(isPhoto);
  const name = nameOf(message.from, message.chatId);
  const shown = photos.slice(0, TILES);
  return (
    <div
      className={cn(
        "grid w-[min(17.5rem,66vw)] max-w-full gap-[3px] overflow-hidden rounded-2xl not-first:mt-0.5 not-last:mb-0.5",
        shown.length > 1 && "grid-cols-2",
        WENT_TO,
      )}
    >
      {shown.map((file, i) => (
        <Photo
          key={file.id}
          chatId={message.chatId}
          file={file}
          label={`Photo ${i + 1} of ${photos.length} from ${name}`}
          more={i === TILES - 1 ? photos.length - TILES : 0}
          className={
            shown.length === 1
              ? "aspect-4/3"
              : shown.length === 3 && i === 0
                ? "col-span-2 aspect-2/1"
                : "aspect-square"
          }
          onOpen={() =>
            showSheet({
              Whole: () => (
                <Viewer
                  chatId={message.chatId}
                  photos={filesOf("photos", message)}
                  first={i}
                />
              ),
            })
          }
        />
      ))}
    </div>
  );
}

/** A photo as a tile that opens it. */
export function Photo({
  chatId,
  file,
  label,
  more = 0,
  className,
  onOpen,
}: {
  chatId: string;
  file: FileView;
  label: string;
  /** How many there are after the last tile. */
  more?: number;
  className: string;
  onOpen: () => void;
}) {
  const { model } = useMessages();
  const addresses = useAddresses(chatId, file);
  const [failed, setFailed] = useState<string | null>(null);
  // Its space is there before the picture, whatever it is.
  const tile = cn(
    "relative block min-w-0 bg-avatar-bg focus-inside focus-visible:z-1",
    className,
  );
  const path = addresses?.small ?? addresses?.full;
  // This page's own copy, which stays under the service's until that has loaded.
  const preview = previewOf(file.id);
  const [, setReleased] = useState(false);
  if (path === undefined || (failed === path && !preview)) {
    const isGone = path === undefined;
    return (
      <button
        type="button"
        disabled={isGone}
        onClick={() => {
          setFailed(null);
          void freshAddresses(model, chatId, file.id);
        }}
        className={cn(
          tile,
          "grid place-content-center justify-items-center gap-2 bg-control-hover p-3 text-center text-fg-muted disabled:cursor-default",
          TYPE.body,
        )}
      >
        <ImageOff aria-hidden className="size-6" />
        <span>{isGone ? NO_LONGER : NOT_LOADED}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-label={label}
      data-photo={file.id}
      onClick={onOpen}
      className={tile}
      style={
        preview && preview !== path
          ? { background: `url("${preview}") center / cover no-repeat` }
          : undefined
      }
    >
      {path && failed !== path && (
        // eslint-disable-next-line @next/next/no-img-element -- a signed address of the messages service's, already the right size
        <img
          src={model.fileUrl(path)}
          alt=""
          draggable={false}
          loading="lazy"
          onLoad={() => {
            if (!preview || preview === path) return;
            forget(file.id);
            setReleased(true);
          }}
          onError={() => {
            setFailed(path);
            // One whose address has ended loads again by itself with a new one.
            if (addresses && addresses.until < now().getTime())
              void freshAddresses(model, chatId, file.id);
          }}
          className="absolute inset-0 size-full object-cover"
        />
      )}
      {more > 0 && (
        <span className="absolute inset-0 grid place-items-center bg-black/60 text-[1.375rem] font-semibold text-white">
          {`+${more}`}
        </span>
      )}
    </button>
  );
}

export function FilesInChat({ message }: Shown) {
  return (
    <div className="grid max-w-full gap-0.5 not-first:mt-0.5 not-last:mb-0.5">
      {message.files.filter(isFile).map((file) => (
        <FileTile key={file.id} chatId={message.chatId} file={file} />
      ))}
    </div>
  );
}

function FileTile({ chatId, file }: { chatId: string; file: FileView }) {
  return (
    <OpenFile chatId={chatId} file={file} className={cn(fileTile, WENT_TO)}>
      {(detail) => <InFileTile name={file.name} detail={detail} />}
    </OpenFile>
  );
}

/** What opens a PDF and downloads any other file, however it looks. */
export function OpenFile({
  chatId,
  file,
  className: look,
  children,
}: {
  chatId: string;
  file: FileView;
  className: string;
  /** Given what kind of file it is and its size, or that it's gone. */
  children: (detail: string) => ReactNode;
}) {
  const { model } = useMessages();
  const addresses = useAddresses(chatId, file, true);
  const [saving, setSaving] = useState(false);
  const inside = children(
    addresses ? detailOf(file) : "This file is no longer available.",
  );
  // On its way, or gone.
  if (!addresses?.download) return <span className={look}>{inside}</span>;
  // The device's own viewer opens it in a tab of its own.
  if (file.type === "application/pdf")
    return (
      <a
        href={model.fileUrl(addresses.full)}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(look, "ph-no-capture hover:bg-control-hover")}
      >
        {inside}
      </a>
    );
  return (
    <button
      type="button"
      aria-busy={saving}
      onClick={() => {
        if (saving) return;
        setSaving(true);
        void saveToDevice(model, chatId, file.id)
          .then((isSaved) => isSaved && sayUnchecked())
          .finally(() => setSaving(false));
      }}
      className={cn(look, "hover:bg-control-hover")}
    >
      {inside}
    </button>
  );
}
