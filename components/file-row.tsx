"use client";

import { CircleAlert, FileText, Image as ImageIcon, Link } from "lucide-react";
import { useState, type ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// One file as a row: a 40px preview square (the picture, or the kind's icon),
// the name, a small line under it, and buttons on the right. A row that opens
// the file is one link across, with the buttons keeping their own targets.

export type FileKind = "image" | "document" | "link";

const ICONS = { image: ImageIcon, document: FileText, link: Link };

function Preview({
  kind,
  thumbnail,
  failed,
}: {
  kind: FileKind;
  thumbnail: string | null;
  failed?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const Icon = ICONS[kind];
  if (failed) {
    return (
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-danger-muted">
        <CircleAlert aria-hidden className="size-4 text-danger-fg" />
      </span>
    );
  }
  return (
    <span className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-canvas-subtle outline-1 -outline-offset-1 outline-border-muted">
      {thumbnail && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- HQ's own links, made fresh each time
        <img
          src={thumbnail}
          alt=""
          onError={() => setBroken(true)}
          className="size-full object-cover object-top"
        />
      ) : (
        <Icon aria-hidden className="size-4 text-fg-muted" />
      )}
    </span>
  );
}

export function FileRow({
  kind,
  name,
  detail,
  thumbnail = null,
  href,
  failed,
  actions,
  children,
}: {
  kind: FileKind;
  name: string;
  /** "PNG · 820 KB", "Web page · canva.com", or why it failed. */
  detail: ReactNode;
  thumbnail?: string | null;
  /** Opens the file in a new tab. */
  href?: string;
  failed?: boolean;
  actions?: ReactNode;
  /** Under the row's text, such as an upload's progress. */
  children?: ReactNode;
}) {
  const text = (
    <span className="min-w-0 flex-1">
      <span className={cn("block truncate", TYPE.itemTitle)}>{name}</span>
      <span
        className={cn(
          "block",
          failed ? "text-danger-fg" : "text-fg-muted",
          TYPE.small,
        )}
      >
        {detail}
      </span>
      {children}
    </span>
  );
  return (
    <li className="relative flex items-center gap-3 px-4 py-2.5 not-first:border-t not-first:border-border-muted md:py-3">
      <Preview kind={kind} thumbnail={thumbnail} failed={failed} />
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="min-w-0 flex-1 text-fg-default no-underline after:absolute after:inset-0"
        >
          {text}
        </a>
      ) : (
        text
      )}
      {actions && (
        <span className="relative flex shrink-0 items-center gap-1">
          {actions}
        </span>
      )}
    </li>
  );
}

/** Rows in their box. */
export function FileRows({ children }: { children: ReactNode }) {
  return (
    <ul className="overflow-hidden rounded-md border border-border-default">
      {children}
    </ul>
  );
}
