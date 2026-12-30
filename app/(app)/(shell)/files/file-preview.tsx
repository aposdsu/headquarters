"use client";

import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from "react";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { buttonClass } from "@/components/ui/button";
import { DialogError } from "@/components/ui/dialog-error";
import { Tooltip } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { KIND_WORDS } from "@/server/shared-files/kinds";
import type { SharedFileRow } from "@/server/shared-files/list";
import type { Opened } from "@/server/shared-files/screen";
import { FileMenu, managed, type FileAction } from "./file-actions";
import { KindIcon } from "./kind-icon";

// A file's preview, opened from a row, a tile or a desktop name: Google's
// viewer for Drive files and PDFs, the whole image for images, the link
// preview card for web pages. Previous and Next move through the list as it's
// sorted, filtered and searched; the address names the file, so Back closes
// the preview and a shared link opens it.

/** How long Google's viewer gets to answer before there's no preview. */
const PREVIEW_WAIT_MS = 10_000;
/** A sideways swipe at least this long moves to the next or previous file. */
const SWIPE_PX = 60;

const iconButton = (extra?: string) =>
  cn(buttonClass("invisible", "icon"), "text-fg-muted", extra);

function OpenButton({
  file,
  className,
}: {
  file: SharedFileRow;
  className?: string;
}) {
  return (
    <a
      href={file.url}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonClass("default", "control", className)}
    >
      <ExternalLink aria-hidden />
      {file.driveFileId ? "Open in Google Drive" : "Open link"}
    </a>
  );
}

export function FilePreview({
  opened,
  manage,
  onMove,
  onClose,
  onClosed,
  onAction,
}: {
  opened: Opened;
  manage: boolean;
  /** Replaces the address with the file at this slug. */
  onMove: (slug: string) => void;
  onClose: () => void;
  /** The preview is gone: where focus goes back to, given the file it showed last. */
  onClosed: (slug: string) => void;
  onAction: (action: FileAction) => void;
}) {
  const { file, position, previous, next } = opened;
  const touch = useRef<{ x: number; y: number } | null>(null);
  const content = useRef<HTMLDivElement>(null);

  // A move waits for the server's answer. A move asked for before the last one
  // has arrived is kept and made once it has, so two presses are two moves.
  const heading = useRef(false);
  const queued = useRef<("previous" | "next")[]>([]);
  function step(direction: "previous" | "next", repeating = false) {
    if (heading.current) {
      // A key held down doesn't pile up moves.
      if (!repeating) queued.current.push(direction);
      return;
    }
    const to = direction === "next" ? next : previous;
    if (!to) {
      queued.current = [];
      return;
    }
    heading.current = true;
    onMove(to);
  }
  const stepNow = useRef(step);
  useEffect(() => {
    stepNow.current = step;
  });
  useEffect(() => {
    // Another answer from the server: the move has arrived.
    heading.current = false;
    const direction = queued.current.shift();
    if (direction) stepNow.current(direction);
  }, [opened]);

  // The arrow keys move through the list, unless a field has the keys.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowLeft") stepNow.current("previous", e.repeat);
      if (e.key === "ArrowRight") stepNow.current("next", e.repeat);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function swipeStart(e: TouchEvent) {
    const t = e.changedTouches[0];
    touch.current = t ? { x: t.clientX, y: t.clientY } : null;
  }
  function swipeEnd(e: TouchEvent) {
    const t = e.changedTouches[0];
    const start = touch.current;
    touch.current = null;
    if (!t || !start) return;
    const dx = t.clientX - start.x;
    // A mostly sideways swipe; an up or down one is the page scrolling.
    if (
      Math.abs(dx) < SWIPE_PX ||
      Math.abs(dx) < Math.abs(t.clientY - start.y)
    ) {
      return;
    }
    step(dx < 0 ? "next" : "previous");
  }

  const menu = manage && <FileMenu item={managed(file)} onChoose={onAction} />;
  const arrows = (
    <>
      <Tooltip label="Previous">
        <button
          type="button"
          aria-label="Previous"
          disabled={!previous}
          onClick={() => step("previous")}
          className={iconButton("disabled:opacity-50")}
        >
          <ChevronLeft aria-hidden />
        </button>
      </Tooltip>
      <Tooltip label="Next">
        <button
          type="button"
          aria-label="Next"
          disabled={!next}
          onClick={() => step("next")}
          className={iconButton("disabled:opacity-50")}
        >
          <ChevronRight aria-hidden />
        </button>
      </Tooltip>
    </>
  );

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-backdrop data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          ref={content}
          aria-describedby={undefined}
          // Focus starts on the preview itself, not on its first button, whose
          // tooltip would open and take the first Escape.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            content.current?.focus();
          }}
          // Nothing opened it as a trigger would, so the list puts focus back.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            onClosed(file.slug);
          }}
          className={cn(
            "fixed z-50 flex flex-col border border-border-default bg-canvas text-[0.9375rem] leading-5.5 shadow-overlay lg:text-sm lg:leading-5",
            "inset-0 max-md:pb-(--toast-room,0px)",
            "md:inset-auto md:top-[calc(50%-var(--toast-room,0px)/2)] md:left-[calc(50%+48px)] md:h-[min(80dvh,calc(100dvh-var(--toast-room,0px)-8px))] md:w-[min(960px,calc(100vw-96px-48px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg",
            "lg:left-1/2 lg:w-[min(960px,calc(100vw-64px))]",
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-border-default p-4">
            <div className="min-w-0">
              <DialogPrimitive.Title
                className={cn(TYPE.sectionTitle, "truncate")}
              >
                {file.name}
              </DialogPrimitive.Title>
              <p className={cn("truncate text-fg-muted", TYPE.small)}>
                {KIND_WORDS[file.kind]}
                {file.driveFileId ? "" : ` · ${file.site}`} · Added by{" "}
                {file.addedBy}, {file.addedOn}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {position && (
                <span
                  className={cn(
                    "hidden text-fg-muted tabular-nums md:inline",
                    TYPE.small,
                  )}
                >
                  {position.at} of {position.of}
                </span>
              )}
              <span className="hidden items-center gap-2 md:flex">
                {arrows}
                <OpenButton file={file} />
                {menu}
              </span>
              <DialogPrimitive.Close
                aria-label="Close"
                className={iconButton()}
              >
                <X aria-hidden />
              </DialogPrimitive.Close>
            </div>
          </header>
          <DialogError className="shrink-0 border-b border-border-default p-4" />

          <div
            className="relative min-h-0 flex-1 bg-canvas-subtle"
            onTouchStart={swipeStart}
            onTouchEnd={swipeEnd}
          >
            <PreviewBody key={file.id} opened={opened} />
          </div>

          <footer className="flex items-center gap-2 border-t border-border-default px-4 py-3 md:hidden">
            {arrows}
            <OpenButton file={file} className="min-w-0 flex-1" />
            {menu}
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Centred({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
      {children}
    </div>
  );
}

function PreviewBody({ opened }: { opened: Opened }) {
  const { file, body } = opened;
  const [state, setState] = useState<"loading" | "ready" | "none">(() =>
    body.type === "none" || (body.type === "card" && !body.preview)
      ? "none"
      : body.type === "card"
        ? "ready"
        : "loading",
  );
  // A viewer that never answers is no viewer.
  useEffect(() => {
    if (state !== "loading") return;
    const timer = setTimeout(() => setState("none"), PREVIEW_WAIT_MS);
    return () => clearTimeout(timer);
  }, [state]);

  if (state === "none") {
    return (
      <Centred>
        <KindIcon kind={file.kind} className="size-6" />
        <p className="text-fg-muted">There&apos;s no preview of this file.</p>
        <OpenButton file={file} />
      </Centred>
    );
  }
  const loading = state === "loading" && (
    <Centred>
      <div role="status" className="flex flex-col items-center gap-2">
        <LoaderCircle
          aria-hidden
          className="size-6 animate-spin text-fg-muted [animation-duration:0.8s] motion-reduce:animate-none"
        />
        <span className={cn("text-fg-muted", TYPE.small)}>
          Loading the preview…
        </span>
      </div>
    </Centred>
  );
  if (body.type === "frame") {
    return (
      <>
        {loading}
        <iframe
          src={body.src}
          title={`Preview of ${file.name}`}
          referrerPolicy="no-referrer"
          onLoad={() => setState("ready")}
          className={cn(
            "size-full border-0",
            state === "loading" && "invisible",
          )}
        />
      </>
    );
  }
  if (body.type === "image") {
    return (
      <>
        {loading}
        <div className="absolute inset-0 flex items-center justify-center overflow-auto p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- served by HQ's own route */}
          <img
            src={body.src}
            alt={file.name}
            onLoad={() => setState("ready")}
            onError={() => setState("none")}
            className={cn(
              "max-h-full max-w-full object-contain",
              state === "loading" && "invisible",
            )}
          />
        </div>
      </>
    );
  }
  // A web page can't be shown inside HQ: its link preview card, or nothing.
  return (
    <div className="flex justify-center overflow-y-auto p-4 pt-6">
      {body.type === "card" && body.preview && (
        <LinkPreviewCard preview={body.preview} />
      )}
    </div>
  );
}
