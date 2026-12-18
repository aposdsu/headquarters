"use client";

import { Mail } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { DESKTOP, TABLET_UP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { Page } from "../../_shell/page-frame";
import { actionBar, actionBarButton, Box } from "../groups/parts";

export type SentRow = {
  id: string;
  subject: string;
  to: string[];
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
 * The emails sent, as rows on phones and tablets and a table on desktop, with
 * "New email" in the header from tablet up and in the action bar on phones.
 * One layout at a time, so each subject is on the page once.
 */
export function SentList({ emails }: { emails: SentRow[] }) {
  const tablet = useMedia(TABLET_UP);
  const desktop = useMedia(DESKTOP);
  const newEmail = (
    <Link
      href="/group-email/new"
      className={cn(buttonClass("primary"), !tablet && actionBarButton)}
    >
      New email
    </Link>
  );
  return (
    <Page
      title="Group email"
      width="list"
      actions={tablet ? newEmail : undefined}
    >
      <div className="max-md:pb-24">
        {emails.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
            <Mail aria-hidden className="size-6 text-fg-muted" />
            <h2 className="text-base leading-6 font-semibold">
              No group emails yet
            </h2>
            <p className="text-fg-muted">
              Emails you send to members show up here.
            </p>
          </div>
        ) : (
          <Box title="Sent" count={emails.length}>
            {desktop ? (
              <li>
                <SentTable emails={emails} />
              </li>
            ) : (
              emails.map((e) => <SentItem key={e.id} e={e} />)
            )}
          </Box>
        )}
      </div>
      {!tablet && (
        <div data-bottom-bar className={actionBar}>
          {newEmail}
        </div>
      )}
    </Page>
  );
}

function SentItem({ e }: { e: SentRow }) {
  return (
    <li className="border-border-muted not-first:border-t">
      <Link
        href={href(e.id)}
        className="block px-4 py-3 hover:bg-control-hover"
      >
        <span className="flex items-start gap-2">
          <span className={cn(TYPE.itemTitle, "line-clamp-2 min-w-0 flex-1")}>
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
        {e.to.length > 0 && (
          <span className={cn("block truncate text-fg-muted", TYPE.small)}>
            To {e.to.join(", ")}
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
            <td className="w-full px-4 py-2">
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
            <td className="px-4 py-2 whitespace-nowrap">{e.to.join(", ")}</td>
            <td className="px-4 py-2 whitespace-nowrap">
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
