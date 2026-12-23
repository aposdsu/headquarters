"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { PostRow, WaitingRow } from "@/server/blog/read";
import { whenText } from "../notifications/notification-row";
import { plural } from "../groups/parts";
import { AuthorAvatar } from "./post-parts";
import { dayAndTime, shortDay, weekday } from "./when";

// The Blog's "Your drafts" and "Waiting for approval" tabs: one box of rows.

const box = "overflow-hidden rounded-md border border-border-default bg-canvas";

function Row({
  href,
  lead,
  title,
  meta,
  children,
}: {
  href: string;
  lead?: ReactNode;
  title: string;
  meta: string;
  children?: ReactNode;
}) {
  return (
    <li className="border-border-muted not-first:border-t">
      <Link
        href={href}
        className="flex min-h-14 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
      >
        {lead}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate",
              TYPE.itemTitle,
              !title && "text-fg-muted",
            )}
          >
            {title || "Untitled post"}
          </span>
          <span className={cn("block text-fg-muted tabular-nums", TYPE.small)}>
            {meta}
          </span>
        </span>
        {children}
      </Link>
    </li>
  );
}

const Muted = ({ children }: { children: string }) => (
  <p className={cn(box, "px-4 py-3 text-fg-muted")}>{children}</p>
);

const LABELS = {
  draft: <StatusLabel>Draft</StatusLabel>,
  submitted: (
    <StatusLabel variant="attention">Waiting for approval</StatusLabel>
  ),
  scheduled: <StatusLabel>Scheduled</StatusLabel>,
  "sent-back": <StatusLabel variant="danger">Sent back</StatusLabel>,
  published: null,
};

export function DraftRows({
  rows,
  timeZone,
  now,
}: {
  rows: PostRow[];
  timeZone: string;
  now: Date;
}) {
  const meta = (row: PostRow) => {
    const what = {
      draft: () =>
        row.changes
          ? "Changes to a published post"
          : `Edited ${whenText(row.at, now, timeZone).replace("Just", "just")}`,
      submitted: () => `Submitted ${weekday(row.at, timeZone)}`,
      scheduled: () => `Publishes ${dayAndTime(row.at, timeZone)}`,
      "sent-back": () =>
        `Sent back by ${row.by} · ${weekday(row.at, timeZone)}`,
      published: () =>
        [
          shortDay(row.at, timeZone, now.toISOString()),
          plural(row.views ?? 0, "view"),
        ].join(" · "),
    }[row.status]();
    return row.changes && row.status !== "draft"
      ? `Changes to a published post · ${what}`
      : what;
  };
  if (!rows.length) return <Muted>No drafts.</Muted>;
  return (
    <ul className={box}>
      {rows.map((row) => (
        <Row
          key={row.id}
          href={
            row.status === "submitted" || row.status === "published"
              ? `/blog/${row.id}`
              : `/blog/${row.id}/edit`
          }
          title={row.title}
          meta={meta(row)}
        >
          {LABELS[row.status]}
        </Row>
      ))}
    </ul>
  );
}

export function WaitingRows({
  rows,
  timeZone,
}: {
  rows: WaitingRow[];
  timeZone: string;
}) {
  if (!rows.length) return <Muted>Nothing is waiting for approval.</Muted>;
  return (
    <ul className={box}>
      {rows.map((row) => (
        <Row
          key={row.id}
          href={`/blog/${row.id}`}
          lead={<AuthorAvatar author={row.author} size={32} />}
          title={row.title}
          meta={
            row.changes
              ? `Changes to a published post · ${row.author.name} · ${weekday(row.at, timeZone)}`
              : `${row.author.name} · submitted ${weekday(row.at, timeZone)}`
          }
        />
      ))}
    </ul>
  );
}
