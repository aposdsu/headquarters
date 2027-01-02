"use client";

import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ServiceAccount } from "@/server/services/accounts";
import type { Service } from "@/server/services/list";
import type { Answer, Figure, Read } from "@/server/services/reading";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../_shell/page-frame";
import { RefreshButton, useServiceReadings } from "../../fresh-on-visit";
import {
  AccountName,
  Box,
  ExternalLink,
  statusOf,
  StatusWord,
  timeOf,
} from "../parts";
import { NeedsJavaScript } from "../needs-javascript";
import { AccountDialog } from "./account-dialog";

export function ServiceView({
  service,
  guide,
  last,
  account,
  timeZone,
}: {
  service: Service;
  /** The guide's address. */
  guide: string;
  last: Read | undefined;
  account: ServiceAccount | undefined;
  timeZone: string;
}) {
  const { reads, checking, refresh, tryAgain } = useServiceReadings(
    [service.slug],
    last ? { [service.slug]: last } : {},
  );
  const read = reads[service.slug];
  const busy = checking.size > 0;
  const reading = read?.reading;
  const checked = busy
    ? "Checking now."
    : read
      ? `Checked at ${timeOf(read.at, timeZone)?.split(", ").at(-1)}.`
      : "";

  return (
    <Page
      title={service.name}
      width="list"
      backLabel="Services"
      backHref="/system/services"
      sub={<span aria-live="polite">{`${service.does} ${checked}`}</span>}
      actions={<RefreshButton busy={busy} onClick={refresh} />}
    >
      <NeedsJavaScript />
      <div className="flex flex-col gap-4">
        {reading &&
          reading.kind !== "no-answer" &&
          reading.problem &&
          service.statusPage && (
            <Flash variant="attention">
              <p className="font-semibold">{`${service.name} reports a problem.`}</p>
              <p>
                {"It may not affect the app. "}
                <ExternalLink href={service.statusPage}>
                  Status page
                </ExternalLink>
              </p>
            </Flash>
          )}
        {reading?.kind === "no-answer" && (
          <Flash
            variant="danger"
            action={
              <Button
                size="small"
                disabled={busy}
                onClick={() => tryAgain(service.slug)}
              >
                Try again
              </Button>
            }
          >
            {`${service.name} didn't answer. The rest of this page still works.`}
          </Flash>
        )}
        {reading?.kind === "no-key" && (
          <Flash variant="info">
            {`The app has no key to read ${service.name} yet. `}
            <ExternalLink href={guide}>Guide</ExternalLink>
          </Flash>
        )}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_296px] lg:items-start">
          <div className="flex flex-col gap-6">
            {!read && busy && (
              <div className="noscript:hidden">
                <Box title="Usage">
                  <div aria-busy>
                    <SkeletonRows widths={[50, 40, 60]} />
                  </div>
                </Box>
              </div>
            )}
            {reading?.kind === "answer" && (
              <Numbers service={service} answer={reading} timeZone={timeZone} />
            )}
            {reading?.kind === "no-numbers" && (
              <Box>
                <p
                  className={cn(
                    "px-4 py-6 text-center text-fg-muted",
                    TYPE.body,
                  )}
                >
                  {"This service has no numbers the app can read. Its "}
                  <ExternalLink href={service.dashboard}>
                    dashboard
                  </ExternalLink>
                  {" has more."}
                </p>
              </Box>
            )}
          </div>
          <Details
            service={service}
            guide={guide}
            read={read}
            account={account}
          />
        </div>
      </div>
    </Page>
  );
}

function Numbers({
  service,
  answer,
  timeZone,
}: {
  service: Service;
  answer: Answer;
  timeZone: string;
}) {
  return (
    <>
      {answer.peopleADay && (
        <PeopleADay days={answer.peopleADay} timeZone={timeZone} />
      )}
      {answer.figures.length > 0 && (
        <Box title="Usage">
          <ul>
            {answer.figures.map((f) => (
              <FigureRow key={f.name} figure={f} />
            ))}
          </ul>
        </Box>
      )}
      {answer.pages && (
        <Box title={service.activity ?? ""}>
          <ul aria-label={service.activity ?? undefined}>
            {answer.pages.map((p) => (
              <li
                key={p.name}
                className="flex items-center justify-between gap-2 border-t border-border-muted px-4 py-3 first:border-t-0"
              >
                <span className={TYPE.itemTitle}>{p.name}</span>
                {/* Placeholder words for the count. */}
                <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
                  {`${p.visits.toLocaleString("en-US")} visits`}
                </span>
              </li>
            ))}
          </ul>
        </Box>
      )}
      {!answer.pages && service.activity && answer.activity.length > 0 && (
        <Box title={service.activity}>
          <ul>
            {answer.activity.map((a, i) => (
              <li
                key={i}
                className="flex items-center justify-between gap-2 border-t border-border-muted px-4 py-3 first:border-t-0"
              >
                <span className="min-w-0">
                  <span className={cn("block", TYPE.itemTitle)}>{a.what}</span>
                  <span
                    className={cn(
                      "block text-fg-muted tabular-nums",
                      TYPE.small,
                    )}
                  >
                    {[timeOf(a.at, timeZone), a.detail]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {a.failed && <StatusLabel variant="danger">Failed</StatusLabel>}
              </li>
            ))}
          </ul>
        </Box>
      )}
    </>
  );
}

function FigureRow({ figure }: { figure: Figure }) {
  return (
    <li className="border-t border-border-muted px-4 py-3 first:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <span className={TYPE.itemTitle}>{figure.name}</span>
        <span
          className={cn(
            "tabular-nums",
            TYPE.body,
            figure.bad && "font-semibold text-danger-fg",
          )}
        >
          {figure.value}
        </span>
      </div>
      {figure.percent !== undefined && (
        <div
          role="meter"
          aria-label={figure.name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={figure.percent}
          aria-valuetext={figure.value}
          className="mt-2 h-2 overflow-hidden rounded-full bg-progress-track"
        >
          <div
            className={cn(
              "h-full rounded-full",
              figure.bad ? "bg-progress-fill-danger" : "bg-accent-emphasis",
            )}
            style={{ width: `${Math.max(figure.percent, 1)}%` }}
          />
        </div>
      )}
      {figure.note && (
        <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{figure.note}</p>
      )}
    </li>
  );
}

/** A bar a day, each with its number over it. Counts only. */
function PeopleADay({
  days,
  timeZone,
}: {
  days: { day: string; people: number }[];
  timeZone: string;
}) {
  const most = Math.max(1, ...days.map((d) => d.people));
  const label = (day: string) =>
    timeOf(`${day}T12:00:00Z`, timeZone)?.split(", ")[0] ?? day;
  return (
    <Box title="People a day" aside={`Last ${days.length} days`}>
      <ul
        aria-label="People a day"
        className="flex h-36 items-end gap-1 px-4 pt-4"
      >
        {days.map((d) => (
          <li
            key={d.day}
            aria-label={`${label(d.day)}: ${d.people}`}
            className="flex flex-1 flex-col items-center justify-end gap-1"
          >
            <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
              {d.people}
            </span>
            <span
              className="w-full rounded-sm bg-accent-emphasis"
              style={{
                height: `${Math.max(2, Math.round((d.people / most) * 96))}px`,
              }}
            />
          </li>
        ))}
      </ul>
      <div
        className={cn(
          "flex justify-between px-4 pt-1 pb-3 text-fg-muted",
          TYPE.small,
        )}
      >
        <span>{label(days[0]?.day ?? "")}</span>
        <span>{label(days.at(-1)?.day ?? "")}</span>
      </div>
    </Box>
  );
}

function Details({
  service,
  guide,
  read,
  account,
}: {
  service: Service;
  guide: string;
  read: Read | undefined;
  account: ServiceAccount | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const status = statusOf(read);
  const fact = (name: string, value: ReactNode) => (
    <div className="border-t border-border-muted px-4 py-3 first:border-t-0">
      <p className={cn("text-fg-muted", TYPE.small)}>{name}</p>
      <div className={cn("mt-0.5", TYPE.body)}>{value}</div>
    </div>
  );
  return (
    <Box title="Details">
      {status && fact("Status", <StatusWord status={status} />)}
      {fact("If it's down", service.ifDown)}
      {fact(
        "Account",
        <>
          <span className="flex flex-wrap items-center gap-x-2">
            <AccountName account={account?.account} />
            <Button
              variant="invisible"
              size="small"
              aria-label={
                account?.account
                  ? `Edit the account for ${service.name}`
                  : `Add account for ${service.name}`
              }
              onClick={() => setEditing(true)}
            >
              {account?.account ? (
                "Edit"
              ) : (
                <>
                  <Plus aria-hidden className="size-4" />
                  Add account
                </>
              )}
            </Button>
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {/* Placeholder words for nobody recorded. */}
            {`Also has access: ${account?.others || "Not recorded"}`}
          </span>
        </>,
      )}
      {service.source && fact("Source", `${service.source}.`)}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border-muted px-4 py-3">
        <ExternalLink href={service.dashboard}>Dashboard</ExternalLink>
        {service.statusPage && (
          <ExternalLink href={service.statusPage}>Status page</ExternalLink>
        )}
        <ExternalLink href={guide}>Guide</ExternalLink>
      </div>
      {editing && (
        <AccountDialog
          service={service}
          account={account}
          onClose={() => setEditing(false)}
        />
      )}
    </Box>
  );
}
