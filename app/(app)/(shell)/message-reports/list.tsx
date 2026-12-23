"use client";

import { ChevronRight, Flag, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";
import { EmptyBox } from "../blog/empty-box";
import type { ShownRow } from "./show";

const PAGE = "/message-reports";

export function ReportsList({
  open,
  closed,
}: {
  open: ShownRow[];
  closed: ShownRow[];
}) {
  const tab = useSearchParams().get("tab") === "closed" ? "closed" : "open";
  const rows = tab === "open" ? open : closed;
  return (
    <>
      <UnderlineTabs
        label="Message reports"
        tabs={[
          { value: "open", label: "Open", count: open.length },
          { value: "closed", label: "Closed" },
        ]}
        value={tab}
        onChange={(next) =>
          // Both lists are here already, so only the address changes.
          window.history.replaceState(
            null,
            "",
            next === "closed" ? `${PAGE}?tab=closed` : PAGE,
          )
        }
        className="mb-4 border-b border-border-default"
      />
      {rows.length > 0 ? (
        <ul className="divide-y divide-border-muted overflow-hidden rounded-md border border-border-default bg-canvas">
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      ) : tab === "open" ? (
        <EmptyBox
          icon={Flag}
          title="No open reports."
          text="When a member reports a message, it shows here and you're notified."
        />
      ) : (
        <EmptyBox
          icon={Flag}
          title="No closed reports."
          text="Reports are deleted after 12 months."
        />
      )}
    </>
  );
}

function Row({ row }: { row: ShownRow }) {
  const { person } = row;
  return (
    <li>
      <Link
        href={`${PAGE}/${row.id}`}
        // The audit log records each time a report is opened, so nothing may
        // open one ahead of a click.
        prefetch={false}
        className="flex items-start gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
      >
        {person ? (
          <MemberAvatar
            initials={person.initials}
            photoUrl={person.photoUrl}
            size={32}
          />
        ) : (
          <SquareAvatar icon={Users} size={32} />
        )}
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className={cn("block", TYPE.itemTitle)}>{row.title}</span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {row.line}
          </span>
          {row.closed && (
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {row.closed}
            </span>
          )}
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 self-center text-fg-muted"
        />
      </Link>
    </li>
  );
}
