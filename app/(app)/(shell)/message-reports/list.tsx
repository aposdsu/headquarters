"use client";

import { Ban, ChevronRight, Flag, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Page } from "@/app/(app)/_shell/page-frame";
import { refusalOf } from "@/components/refusal";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn, within15s } from "@/lib/utils";
import { EmptyBox } from "../blog/empty-box";
import { turnOnFor } from "./actions";
import type { ShownOff, ShownRow } from "./show";
import { TurnOnDialog } from "./turn-on-dialog";

const PAGE = "/message-reports";
const TABS = ["open", "closed", "sending-off"] as const;
const BOX =
  "divide-y divide-border-muted overflow-hidden rounded-md border border-border-default bg-canvas";

export function ReportsList({
  open,
  closed,
  off,
}: {
  open: ShownRow[];
  closed: ShownRow[];
  off: ShownOff[];
}) {
  const asked = useSearchParams().get("tab");
  const tab = TABS.find((one) => one === asked) ?? "open";
  const rows = tab === "open" ? open : closed;
  // Turned on here, and gone before the page is read again.
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const stillOff = off.filter((row) => !on.has(row.key));
  return (
    <Page
      title="Message reports"
      width="list"
      tabs={
        <UnderlineTabs
          label="Message reports"
          tabs={[
            { value: "open", label: "Open", count: open.length },
            { value: "closed", label: "Closed" },
            {
              value: "sending-off",
              label: "Sending is off",
              count: stillOff.length,
            },
          ]}
          value={tab}
          onChange={(next) =>
            // Every list is here already, so only the address changes.
            window.history.replaceState(
              null,
              "",
              next === "open" ? PAGE : `${PAGE}?tab=${next}`,
            )
          }
          className="mb-4 border-b border-border-default"
        />
      }
    >
      {tab === "sending-off" ? (
        <SendingOff
          rows={stillOff}
          onTurnedOn={({ key }) => setOn((were) => new Set(were).add(key))}
        />
      ) : rows.length > 0 ? (
        <ul className={BOX}>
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
    </Page>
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

/** Everyone whose sending is off, latest first, with a way to turn it back on. */
function SendingOff({
  rows,
  onTurnedOn,
}: {
  rows: ShownOff[];
  onTurnedOn: (row: ShownOff) => void;
}) {
  const [asking, setAsking] = useState<ShownOff | null>(null);
  const [busy, setBusy] = useState(false);
  /** Where focus goes once a row is gone: a member's button, or the tab. */
  const next = useRef<string | null>(null);

  async function turnOn(row: ShownOff) {
    setBusy(true);
    const answer = await within15s(turnOnFor({ memberId: row.id })).catch(
      () => null,
    );
    setBusy(false);
    if (!answer?.ok) {
      // Someone signed out is asked to sign in again instead.
      if (answer?.error !== "not-signed-in")
        toast.error(
          (answer && refusalOf(answer)) ??
            "Couldn't turn on sending. Try again.",
        );
      return;
    }
    const at = rows.findIndex((one) => one.key === row.key);
    const after = rows[at + 1] ?? rows[at - 1];
    next.current = after
      ? `[data-turn-on="${after.id}"]`
      : '[data-tab="sending-off"]';
    onTurnedOn(row);
    setAsking(null);
    if (answer.data.changed)
      toast.success(`Sending is on for ${row.name}. They were told.`);
    else toast.info(`Sending is already on for ${row.name}.`);
  }

  return (
    <>
      {rows.length > 0 ? (
        <ul className={BOX}>
          {rows.map((row) => (
            <li key={row.key} className="flex items-start gap-3 px-4 py-3">
              <MemberAvatar
                initials={row.initials}
                photoUrl={row.photoUrl}
                size={32}
              />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-2 lg:flex-row lg:items-center lg:gap-3">
                <div className="min-w-0 wrap-anywhere lg:flex-1">
                  <Link
                    href={`/members/${row.id}`}
                    className={cn("text-link", TYPE.itemTitle)}
                  >
                    {row.name}
                  </Link>
                  <p className={cn("text-fg-muted", TYPE.small)}>{row.line}</p>
                </div>
                <Button
                  size="small"
                  data-turn-on={row.id}
                  onClick={() => setAsking(row)}
                >
                  Turn on sending
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyBox
          icon={Ban}
          title="No one here."
          text="When someone's sending is turned off from a report, they show here until it's turned back on."
        />
      )}
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => !open && !busy && setAsking(null)}
      >
        {asking && (
          <TurnOnDialog
            who={asking}
            busy={busy}
            onTurnOn={() => void turnOn(asking)}
            onCloseAutoFocus={(event) => {
              const to =
                next.current &&
                document.querySelector<HTMLElement>(next.current);
              next.current = null;
              if (!to) return;
              event.preventDefault();
              to.focus();
            }}
          />
        )}
      </Dialog>
    </>
  );
}
