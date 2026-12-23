import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { loadSwitches, type SwitchView } from "@/server/features/switches";
import { Page } from "../../_shell/page-frame";
import { requireSystemPage } from "@/server/system-page-access";

// Every feature still being built, with who sees it. The system layout lets
// in the system admin and the admins it gave this to.
export const instant = false;

const STATE = {
  off: { label: "Off", variant: "default" },
  some: { label: "Some people", variant: "accent" },
  everyone: { label: "Everyone", variant: "success" },
} as const;

const COLUMNS = "lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_14rem]";

function Row({ s }: { s: SwitchView }) {
  const state = STATE[s.state];
  const who =
    s.reach === undefined
      ? null
      : `${s.audience.map((a) => a.name).join(", ")} · ${s.reach} ${s.reach === 1 ? "person" : "people"}`;
  const changed = s.changed
    ? `${s.changed.on} by ${s.changed.by}`
    : "Never changed";
  return (
    <div role="row" className="border-t border-border-muted first:border-0">
      <div role="cell">
        <Link
          href={`/system/feature-switches/${s.name}`}
          className={cn(
            "flex flex-wrap items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover lg:gap-4",
            COLUMNS,
          )}
        >
          <span className="min-w-20 flex-1">
            <span className={cn("mr-2", TYPE.itemTitle)}>{s.label}</span>
            <StatusLabel variant={state.variant} className="lg:hidden">
              {state.label}
            </StatusLabel>
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {s.covers}
            </span>
            <span className={cn("block text-fg-muted lg:hidden", TYPE.small)}>
              {who && <span className="block">{who}</span>}
              {s.changed ? `Changed ${changed}` : changed}
            </span>
          </span>
          <span className="hidden min-w-0 flex-wrap items-center gap-2 lg:flex">
            <StatusLabel variant={state.variant}>{state.label}</StatusLabel>
            {who && (
              <span className={cn("text-fg-muted", TYPE.small)}>{who}</span>
            )}
          </span>
          <span className={cn("hidden text-fg-muted lg:block", TYPE.small)}>
            {changed}
          </span>
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-fg-muted lg:hidden"
          />
        </Link>
      </div>
    </div>
  );
}

export default async function FeatureSwitchesPage() {
  await requireSystemPage("/system/feature-switches");
  // Read at request time: who sees a feature changes.
  await connection();
  const switches = await loadSwitches(getDb());
  return (
    <Page title="Feature switches" width="list">
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        Features still being built. Changes reach everyone within a minute.
      </p>
      {switches.length === 0 ? (
        <p>No feature switches. Every feature is out for everyone.</p>
      ) : (
        <div
          role="table"
          aria-label="Feature switches"
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <div
            role="row"
            className={cn(
              "hidden gap-4 border-b border-border-default bg-canvas-subtle px-4 py-2 font-semibold text-fg-muted",
              COLUMNS,
              TYPE.small,
            )}
          >
            <span role="columnheader">Feature</span>
            <span role="columnheader">Who sees it</span>
            <span role="columnheader">Last changed</span>
          </div>
          <div role="rowgroup">
            {switches.map((s) => (
              <Row key={s.name} s={s} />
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}
