"use client";

import { Globe, Play } from "lucide-react";
import { useState } from "react";
import { TYPE } from "@/components/ui/type";
import type { EventOf } from "@/lib/messages/contract";
import type { MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import { WENT_TO } from "../message";

// A link's card in a chat. All of it is what the service read and kept, so
// drawing it asks the other site for nothing.

export type LinkCard = NonNullable<EventOf<"link">["card"]>;

export const linkOf = (message: MessageView): LinkCard | null =>
  message.card?.kind === "link" ? message.card : null;

/** A picture less wide than this would be blurred across a whole card. */
const SMALL = 200;
const WIDE = 1.91;

/** Whether a picture is nearer to wide than to square, by how much would be cut off. */
const isWide = ({ width, height }: { width: number; height: number }) =>
  width / height > Math.sqrt(WIDE);

/** Its picture, or null when it has none that can still be shown. */
function usePicture({ picture }: Pick<LinkCard, "picture">) {
  const { model } = useMessages();
  const [failed, setFailed] = useState<string | null>(null);
  if (!picture || picture.address === failed) return null;
  return {
    ...picture,
    src: model.fileUrl(picture.address),
    onError: () => setFailed(picture.address),
  };
}

function PlayMark({ small = false }: { small?: boolean }) {
  return (
    <span
      className={cn(
        "absolute inset-0 m-auto flex items-center justify-center rounded-full bg-black/65 text-white",
        small ? "size-6" : "size-12",
      )}
    >
      <Play
        aria-hidden
        className={cn("fill-current", small ? "size-3" : "size-5.5")}
      />
    </span>
  );
}

/** The 56px picture, or a globe. */
export function Thumb({ card }: { card: LinkCard | null }) {
  const picture = usePicture({ picture: card?.picture ?? null });
  return (
    <span className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[0.625rem] bg-control-hover text-fg-muted">
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- the service keeps it, and it's as small as it gets
        <img
          src={picture.src}
          alt=""
          onError={picture.onError}
          className="size-full object-cover"
        />
      ) : (
        <Globe aria-hidden className="size-6" />
      )}
      {picture && card?.video && <PlayMark small />}
    </span>
  );
}

function Words({ title, site }: LinkCard) {
  return (
    <>
      <span className="line-clamp-2 text-[0.9375rem] leading-[1.3] font-semibold wrap-anywhere">
        {title}
      </span>
      {/* All of it: its end says whose site it is. */}
      <span className={cn("block wrap-anywhere text-fg-muted", TYPE.small)}>
        {site}
      </span>
    </>
  );
}

/** The card: its picture on top, or a small one beside its title. */
export function LinkInChat({ message }: { message: MessageView }) {
  const card = linkOf(message)!;
  const picture = usePicture(card);
  const big = picture && picture.width >= SMALL ? picture : null;
  return (
    <a
      href={card.address}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "mt-0.75 w-75 max-w-full overflow-hidden rounded-2xl border border-border-default bg-canvas",
        big ? "block" : "flex min-h-18.5 items-center gap-3 py-2 pr-3 pl-2",
        WENT_TO,
      )}
    >
      {big ? (
        <>
          <span className="relative block border-b border-border-default">
            {/* eslint-disable-next-line @next/next/no-img-element -- the service keeps it at the size its page gave */}
            <img
              src={big.src}
              alt=""
              width={big.width}
              height={big.height}
              onError={big.onError}
              className={cn(
                "w-full object-cover",
                isWide(big) ? "aspect-[1.91]" : "aspect-square",
              )}
            />
            {card.video && <PlayMark />}
          </span>
          <span className="block px-3.5 pt-2.5 pb-3">
            <Words {...card} />
          </span>
        </>
      ) : (
        <>
          <Thumb card={card} />
          <span className="min-w-0">
            <Words {...card} />
          </span>
        </>
      )}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
