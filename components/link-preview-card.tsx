"use client";

import { Link2, Play, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { LinkPreview } from "@/server/links/preview";

// A pasted link's preview card: the site, the title, a little of the
// description and the page's image. Its pictures come through HQ's server,
// never straight from the other site. In the editor it has an x that removes
// it; for readers the whole card is one link that opens the page.

const BOX =
  "relative w-full max-w-[560px] rounded-md border border-border-default bg-canvas p-3";
const PICTURE =
  "rounded-md bg-canvas-subtle outline-1 -outline-offset-1 outline-border-muted";
// Room for the x at the top right: the content keeps clear of it.
const CLEAR_OF_X = "pr-9";

/** Where the card's image or icon comes from: always HQ itself. */
export function previewImageSrc(url: string, part: "image" | "icon"): string {
  return `/api/link-preview/image?${new URLSearchParams({ url, part })}`;
}

function RemoveButton({ onRemove }: { onRemove: () => void }) {
  return (
    <Tooltip label="Remove preview">
      <Button
        variant="invisible"
        size="icon"
        aria-label="Remove preview"
        // Keeps the editor's caret where it is.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onRemove}
        className="absolute top-1 right-1 size-8 lg:size-8"
      >
        <X aria-hidden className="text-fg-muted" />
      </Button>
    </Tooltip>
  );
}

function SiteLine({ preview }: { preview: LinkPreview }) {
  const [noIcon, setNoIcon] = useState(!preview.iconUrl);
  return (
    <div className="flex min-w-0 items-center gap-2">
      {noIcon ? (
        <Link2 aria-hidden className="size-4 shrink-0 text-fg-muted" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- served by HQ's own route
        <img
          src={previewImageSrc(preview.url, "icon")}
          alt=""
          width={16}
          height={16}
          onError={() => setNoIcon(true)}
          className="size-4 shrink-0 rounded-[3px]"
        />
      )}
      <span className={cn(TYPE.small, "truncate text-fg-muted")}>
        {preview.site}
      </span>
    </div>
  );
}

/** A large image (videos, articles) goes on top; a small one on the right. */
function isLarge(preview: LinkPreview): boolean {
  const { imageWidth: w, imageHeight: h } = preview;
  return w !== null && h !== null && w >= 400 && w > h;
}

function PlayMark() {
  return (
    <span
      aria-hidden
      className="absolute top-1/2 left-1/2 flex size-12 -translate-1/2 items-center justify-center rounded-full bg-backdrop"
    >
      <Play className="size-10 fill-white p-2 text-white" />
    </span>
  );
}

function Contents({ preview }: { preview: LinkPreview }) {
  const [noImage, setNoImage] = useState(!preview.imageUrl);
  const image = noImage ? null : previewImageSrc(preview.url, "image");
  const large = image !== null && isLarge(preview);

  const text =
    preview.kind === "x-post" && preview.author ? (
      <div className="min-w-0 flex-1">
        <SiteLine preview={preview} />
        <p className={cn(TYPE.body, "mt-1 truncate")}>
          <span className="font-semibold text-fg-default">
            {preview.author.name}
          </span>{" "}
          <span className={cn(TYPE.small, "text-fg-muted")}>
            @{preview.author.handle}
          </span>
        </p>
        {preview.description && (
          <p className={cn(TYPE.body, "mt-1 line-clamp-4 text-fg-default")}>
            {preview.description}
          </p>
        )}
      </div>
    ) : (
      <div className="min-w-0 flex-1">
        <SiteLine preview={preview} />
        <p
          className={cn(
            TYPE.body,
            "mt-1 line-clamp-2 font-semibold text-fg-default",
          )}
        >
          {preview.title}
        </p>
        {preview.description && (
          <p className={cn(TYPE.small, "mt-1 line-clamp-2 text-fg-muted")}>
            {preview.description}
          </p>
        )}
      </div>
    );

  if (!image) return text;
  if (large) {
    return (
      <div>
        <div
          className={cn(PICTURE, "relative max-h-60 overflow-hidden")}
          style={{
            aspectRatio: `${preview.imageWidth} / ${preview.imageHeight}`,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- served by HQ's own route */}
          <img
            src={image}
            alt=""
            onError={() => setNoImage(true)}
            className="w-full rounded-md object-cover object-top"
          />
          {preview.video && <PlayMark />}
        </div>
        <div className="mt-3">{text}</div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-3">
      {text}
      <div className={cn(PICTURE, "relative shrink-0 overflow-hidden")}>
        {/* eslint-disable-next-line @next/next/no-img-element -- served by HQ's own route */}
        <img
          src={image}
          alt=""
          onError={() => setNoImage(true)}
          className="size-20 rounded-md object-cover md:size-[120px]"
        />
        {preview.video && <PlayMark />}
      </div>
    </div>
  );
}

/** The card as readers see it: one link that opens the page in a new tab. */
export function LinkPreviewCard({ preview }: { preview: LinkPreview }) {
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(BOX, "block no-underline hover:bg-canvas-subtle")}
    >
      {/* The link's name is its title and site; it's text rather than an
          aria-label so the words on the card never contradict it. */}
      <span className="sr-only">
        {preview.title}, {preview.site}, opens in a new tab
      </span>
      <div aria-hidden>
        <Contents preview={preview} />
      </div>
    </a>
  );
}

/** The card in the editor, with the x that takes it away. */
export function EditableLinkPreviewCard({
  preview,
  onRemove,
}: {
  preview: LinkPreview;
  onRemove: () => void;
}) {
  return (
    <div className={BOX} data-testid="link-preview-card">
      <div className={CLEAR_OF_X}>
        <Contents preview={preview} />
      </div>
      <RemoveButton onRemove={onRemove} />
    </div>
  );
}

const BAR =
  "animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none";

/** While HQ reads the page: the card's shape in skeleton bars, with its x. */
export function LinkPreviewSkeleton({ onRemove }: { onRemove: () => void }) {
  return (
    <div className={BOX} data-testid="link-preview-loading">
      <div aria-hidden className={cn(CLEAR_OF_X, "flex items-start gap-3")}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className={cn(BAR, "size-4 rounded-[3px]")} />
            <div className={cn(BAR, "h-3 w-[30%]")} />
          </div>
          <div className={cn(BAR, "mt-2 h-3 w-[70%]")} />
          <div className={cn(BAR, "mt-2 h-3 w-[90%]")} />
        </div>
        <div
          className={cn(BAR, "size-20 shrink-0 rounded-md md:size-[120px]")}
        />
      </div>
      <RemoveButton onRemove={onRemove} />
    </div>
  );
}
