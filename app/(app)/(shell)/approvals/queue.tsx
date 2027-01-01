"use client";

import { Inbox } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { RequirementLabel } from "@/components/requirement-label";
import { DetailsPanel, PanelLink } from "@/components/ui/details-panel";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";
import type { CreditLabel } from "@/server/closing";

export type ApprovalKindName =
  "closed-events" | "suggested-events" | "blog-posts" | "form-answers";

/** One waiting item: where it opens and how its row reads. */
export type ApprovalRow = {
  /** Names it in the address: "closed-events:<id>". */
  key: string;
  /** Its own page. */
  href: string;
  title: string;
  /** The muted line under the title. */
  line: string;
  credit?: CreditLabel[];
  /** A 32px avatar before the text, for posts and form answers. */
  avatar?: { initials: string; photoUrl: string | null };
};

export type ApprovalBox = {
  kind: ApprovalKindName;
  /** "Closed events" */
  title: string;
  /** "No closed events to approve." */
  empty: string;
  rows: ApprovalRow[];
  /** Shown above the rows, in small muted text. */
  note?: string;
};

export type OpenApproval = {
  key: string;
  title: string;
  fullPage: string;
  body: ReactNode;
};

const PAGE = "/approvals";
const openIn = (key: string) => `${PAGE}?open=${encodeURIComponent(key)}`;

function Row({ row, openKey }: { row: ApprovalRow; openKey?: string }) {
  const text = (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="font-semibold">{row.title}</span>
      <span className={cn("text-fg-muted", TYPE.small)}>{row.line}</span>
      {row.credit && row.credit.length > 0 && (
        <span className="flex flex-wrap gap-2">
          {row.credit.map((c) => (
            <RequirementLabel key={c.text} color={c.color}>
              {c.text}
            </RequirementLabel>
          ))}
        </span>
      )}
    </span>
  );
  return (
    <li>
      <PanelLink
        row={row.key}
        href={row.href}
        panelHref={openIn(row.key)}
        open={row.key === openKey}
        className="flex items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
      >
        {row.avatar && (
          <MemberAvatar
            size={32}
            initials={row.avatar.initials}
            photoUrl={row.avatar.photoUrl}
          />
        )}
        {text}
      </PanelLink>
    </li>
  );
}

function Box({
  box,
  untitled,
  openKey,
}: {
  box: ApprovalBox;
  /** A kind's own tab: the tab already says what it holds. */
  untitled: boolean;
  openKey?: string;
}) {
  return (
    <section
      aria-label={untitled ? box.title : undefined}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      {!untitled && (
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 className={TYPE.sectionTitle}>{box.title}</h2>
          <Counter>{box.rows.length}</Counter>
        </div>
      )}
      {box.note && (
        <p className={cn("px-4 pt-3 text-fg-muted", TYPE.small)}>{box.note}</p>
      )}
      {box.rows.length === 0 ? (
        <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
          {box.empty}
        </p>
      ) : (
        <ul className="divide-y divide-border-muted">
          {box.rows.map((row) => (
            <Row key={row.key} row={row} openKey={openKey} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function Approvals({
  boxes,
  emptyLine,
  panel,
  asked,
}: {
  /** One for each kind this member can approve, in the page's order. */
  boxes: ApprovalBox[];
  /** What to say when nothing waits, naming the kinds they can approve. */
  emptyLine: string;
  panel?: OpenApproval | null;
  /** The item the address names, whether or not it is still waiting. */
  asked?: string | null;
}) {
  const router = useRouter();
  const openKey = panel?.key;
  // A shared link opens the tab its item is in.
  const [tab, setTab] = useState<"all" | ApprovalKindName>(() => {
    const own = boxes.find((b) => b.rows.some((r) => r.key === openKey));
    return boxes.length > 1 && own ? own.kind : "all";
  });
  const total = boxes.reduce((n, b) => n + b.rows.length, 0);
  const single = boxes.length === 1;
  const shown =
    tab === "all"
      ? boxes.filter((b) => b.rows.length > 0)
      : boxes.filter((b) => b.kind === tab);
  const inOrder = shown.flatMap((b) => b.rows);
  const at = inOrder.findIndex((r) => r.key === openKey);
  // Where the open row sat, to move on to its neighbour once it leaves.
  const last = useRef<{ keys: string[]; at: number } | null>(null);
  useEffect(() => {
    if (panel && at >= 0) {
      last.current = { keys: inOrder.map((r) => r.key), at };
      return;
    }
    if (!asked || panel) return;
    const was = last.current;
    const left = new Set(inOrder.map((r) => r.key));
    const next = was
      ? [
          ...was.keys.slice(was.at + 1),
          ...was.keys.slice(0, was.at).reverse(),
        ].find((k) => left.has(k))
      : undefined;
    router.replace(next ? openIn(next) : PAGE, { scroll: false });
  }, [asked, panel, at, inOrder, router]);
  return (
    <div className="flex flex-col gap-4">
      {!single && (
        <UnderlineTabs
          label="Approvals"
          tabs={[
            { value: "all", label: "All", count: total },
            ...boxes.map((b) => ({
              value: b.kind,
              label: b.title,
              count: b.rows.length,
            })),
          ]}
          value={tab}
          onChange={setTab}
          className="border-b border-border-default"
        />
      )}
      {total === 0 && tab === "all" ? (
        <section className="flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas px-4 py-12 text-center">
          <Inbox aria-hidden className="size-6 text-fg-muted" />
          <h2 className={TYPE.sectionTitle}>
            Nothing waiting for your approval
          </h2>
          <p className="text-fg-muted">{emptyLine}</p>
        </section>
      ) : (
        <div className="flex flex-col gap-6">
          {shown.map((b) => (
            <Box
              key={b.kind}
              box={b}
              untitled={tab !== "all"}
              openKey={openKey}
            />
          ))}
        </div>
      )}
      {panel && (
        <DetailsPanel
          row={panel.key}
          title={panel.title}
          fullPage={panel.fullPage}
          position={at < 0 ? "" : `${at + 1} of ${inOrder.length}`}
          previous={at > 0 ? openIn(inOrder[at - 1]!.key) : null}
          next={
            at >= 0 && at < inOrder.length - 1
              ? openIn(inOrder[at + 1]!.key)
              : null
          }
          close={PAGE}
        >
          {panel.body}
        </DetailsPanel>
      )}
    </div>
  );
}
