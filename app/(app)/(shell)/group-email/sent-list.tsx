"use client";

import { Mail } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { ByWidth } from "@/components/ui/by-width";
import { buttonClass } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { DESKTOP, TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { FailedFlash, type Failure } from "../../_shell/failed";
import { Page } from "../../_shell/page-frame";
import { actionBar, actionBarButton, Box } from "../groups/parts";
import { ShowMore, TablePages } from "../list-paging";

export type SentRow = {
  id: string;
  subject: string;
  to: string;
  sentBy: { name: string; initials: string } | null;
  /** "Mon, Mar 15", and with the time for the desktop table. */
  day: string;
  when: string;
  covered: number;
  sent: number;
  sending: boolean;
  skipped: number;
};

const href = (id: string) => `/group-email/${id}`;

/**
 * The Group email page around its content in every state, with "New email"
 * in the header from tablet up and in the action bar on phones, so the header
 * never moves.
 */
function ListFrame({ children }: { children: ReactNode }) {
  const tablet = useMedia(TABLET_UP);
  // Until the scripts run both are drawn, and the styles show the one that fits.
  const hydrated = useHydrated();
  const newEmail = (className: string) => (
    <Link
      href="/group-email/new"
      className={cn(buttonClass("primary"), className)}
    >
      New email
    </Link>
  );
  return (
    <Page
      title="Group email"
      width="full"
      actions={(!hydrated || tablet) && newEmail("max-md:hidden")}
    >
      <div className="max-md:pb-24">{children}</div>
      {(!hydrated || !tablet) && (
        <div data-bottom-bar className={cn(actionBar, "md:hidden")}>
          {newEmail(actionBarButton)}
        </div>
      )}
    </Page>
  );
}

/**
 * The emails sent, as rows on phones and tablets and a table on desktop.
 * One layout at a time, so each subject is on the page once.
 */
export function SentList({
  emails,
  total,
  offset,
  size,
}: {
  emails: SentRow[];
  /** Every email sent, not only the ones here. */
  total: number;
  /** The first one's place among them, and the table's rows per page. */
  offset: number;
  size: number;
}) {
  const desktop = useMedia(DESKTOP);
  return (
    <ListFrame>
      {total === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <Mail aria-hidden className="size-6 text-fg-muted" />
          <h2 className="text-base leading-6 font-semibold">
            No group emails yet
          </h2>
        </div>
      ) : (
        <ByWidth desktop={desktop}>
          {(wide) => (
            <>
              <Box title="Sent" count={total}>
                {wide ? (
                  <li>
                    <SentTable emails={emails} />
                  </li>
                ) : (
                  emails.map((e) => <SentItem key={e.id} e={e} />)
                )}
              </Box>
              {wide ? (
                <TablePages
                  offset={offset}
                  shown={emails.length}
                  total={total}
                  size={size}
                />
              ) : (
                <ShowMore
                  offset={offset}
                  shown={emails.length}
                  total={total}
                  rows="[data-sent-email]"
                  things="emails"
                />
              )}
            </>
          )}
        </ByWidth>
      )}
    </ListFrame>
  );
}

const BAR =
  "h-3 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none";

/** While it loads: 3 skeleton rows, or on desktop the table's header and 5 rows. */
export function SentLoading() {
  const desktop = useMedia(DESKTOP);
  return (
    <ListFrame>
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <ByWidth desktop={desktop}>
          {(wide) =>
            wide ? (
              <table aria-hidden className="w-full border-collapse text-left">
                <thead>
                  <tr className={cn("text-fg-muted", TYPE.small)}>
                    <Th>Subject</Th>
                    <Th>To</Th>
                    <Th>Sent by</Th>
                    <Th>Sent</Th>
                    <Th right>Delivered</Th>
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4].map((row) => (
                    <tr key={row} className="border-t border-border-muted">
                      {[60, 80, 80, 80, 60].map((w, cell) => (
                        <td key={cell} className="px-4 py-4">
                          <div className={BAR} style={{ width: `${w}%` }} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <SkeletonRows />
            )
          }
        </ByWidth>
      </div>
    </ListFrame>
  );
}

/** A Group email page that failed to load. The shell around it still works. */
export function SentFailed(failure: Failure) {
  return (
    <ListFrame>
      <FailedFlash {...failure} />
    </ListFrame>
  );
}

function SentItem({ e }: { e: SentRow }) {
  return (
    <li className="border-border-muted not-first:border-t">
      <Link
        href={href(e.id)}
        data-sent-email
        className="block px-4 py-3 focus-inside hover:bg-control-hover"
      >
        <span className="flex flex-wrap items-start gap-2">
          <span className={cn(TYPE.itemTitle, "line-clamp-2 min-w-20 flex-1")}>
            {e.subject}
          </span>
          {e.sending && <StatusLabel variant="attention">Sending</StatusLabel>}
        </span>
        <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
          {[e.sentBy?.name, e.day, `${e.sent} sent`]
            .filter(Boolean)
            .join(" · ")}
          {e.skipped > 0 && (
            <>
              {" · "}
              <span className="text-danger-fg">{e.skipped} skipped</span>
            </>
          )}
        </span>
        {e.to && (
          <span className={cn("block truncate text-fg-muted", TYPE.small)}>
            To {e.to}
          </span>
        )}
      </Link>
    </li>
  );
}

function SentTable({ emails }: { emails: SentRow[] }) {
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr className={cn("text-fg-muted", TYPE.small)}>
          <Th>Subject</Th>
          <Th>To</Th>
          <Th>Sent by</Th>
          <Th>Sent</Th>
          <Th right>Delivered</Th>
        </tr>
      </thead>
      <tbody>
        {emails.map((e) => (
          <tr key={e.id} className="border-t border-border-muted align-middle">
            {/* Below xl, long names wrap so "Delivered" stays in sight. */}
            <td className="px-4 py-2 xl:w-full">
              <Link
                href={href(e.id)}
                className={cn(TYPE.itemTitle, "text-link")}
              >
                {e.subject}
              </Link>
              {e.sending && (
                <StatusLabel variant="attention" className="ml-2 align-middle">
                  Sending
                </StatusLabel>
              )}
            </td>
            <td className="px-4 py-2">
              <span className="block max-w-64 break-words xl:w-max">
                {e.to}
              </span>
            </td>
            <td className="px-4 py-2 xl:whitespace-nowrap">
              {e.sentBy && (
                <span className="flex items-center gap-2">
                  <MemberAvatar initials={e.sentBy.initials} size={24} />
                  {e.sentBy.name}
                </span>
              )}
            </td>
            <td className="px-4 py-2 whitespace-nowrap">{e.when}</td>
            <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums">
              {e.sent} of {e.covered}
              {e.skipped > 0 && (
                <span className={cn("block text-danger-fg", TYPE.small)}>
                  {e.skipped} skipped
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Th({ children, right }: { children: ReactNode; right?: boolean }) {
  return (
    <th
      scope="col"
      className={cn("px-4 py-2 font-semibold", right && "text-right")}
    >
      {children}
    </th>
  );
}
