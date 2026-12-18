"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { FileKind } from "@/server/shared-files/kinds";
import { KindIcon } from "./kind-icon";

// What shows in a file's preview square or tile: its thumbnail, cropped to
// fill from the top centre, or the kind's icon while the picture loads, when
// there is none and when it fails. Never a broken image. The picture is
// decoration (alt=""): the name beside it says what the file is.

/** The 40px square on a row, with the same 6px radius and inner outline as the upload field's. */
const SQUARE =
  "relative flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-canvas-subtle outline outline-1 -outline-offset-1 outline-border-muted";

export function FilePicture({
  src,
  kind,
  unavailable = false,
  className,
  iconClass = "size-4",
}: {
  src: string | null;
  kind: FileKind;
  /** The daily check found it no longer opens: a danger square, no picture. */
  unavailable?: boolean;
  /** The box the picture fills: the 40px square by default. */
  className?: string;
  iconClass?: string;
}) {
  const [shown, setShown] = useState<"waiting" | "loaded" | "failed">(
    "waiting",
  );
  const image = useRef<HTMLImageElement>(null);
  // A picture that finished loading before this page's script ran has missed
  // its load event.
  useEffect(() => {
    const img = image.current;
    if (img?.complete) setShown(img.naturalWidth > 0 ? "loaded" : "failed");
  }, [src]);

  if (unavailable) {
    return (
      <span className={cn(SQUARE, "bg-danger-muted", className ?? "size-10")}>
        <CircleAlert aria-hidden className={cn(iconClass, "text-danger-fg")} />
      </span>
    );
  }
  return (
    <span className={cn(SQUARE, className ?? "size-10")}>
      {shown !== "loaded" && <KindIcon kind={kind} className={iconClass} />}
      {src && shown !== "failed" && (
        // eslint-disable-next-line @next/next/no-img-element -- served by HQ's own route
        <img
          ref={image}
          src={src}
          alt=""
          loading="lazy"
          onLoad={() => setShown("loaded")}
          onError={() => setShown("failed")}
          className={cn(
            "absolute inset-0 size-full object-cover object-top",
            shown !== "loaded" && "opacity-0",
          )}
        />
      )}
    </span>
  );
}
