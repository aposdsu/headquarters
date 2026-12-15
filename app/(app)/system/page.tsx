import { Archive, ExternalLink } from "lucide-react";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { Meter, MeterUnreadable } from "@/components/meter";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { readSystemPage, type SystemPage } from "@/server/system-page";
import { Page } from "../_shell/page-frame";
import { ReadAgain } from "./read-again";

// The System page: what each service HQ depends on has used, read when the
// page opens or on "Read again", never in the background.
export const instant = false;

const box = "overflow-hidden rounded-md border border-border-default bg-canvas";

export default function SystemPage() {
  return (
    <Page title="System" width="list">
      <Suspense fallback={<Loading />}>
        <Readings />
      </Suspense>
    </Page>
  );
}

function Loading() {
  return (
    <div aria-busy className={box}>
      <SkeletonRows widths={[50, 40]} />
    </div>
  );
}

function Box({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={box}>
      <header className="flex items-center justify-between gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
        <h2 className={TYPE.sectionTitle}>{title}</h2>
        {aside && (
          <span className={cn("text-fg-muted", TYPE.small)}>{aside}</span>
        )}
      </header>
      {children}
    </section>
  );
}

const gb = (bytes: number) => `${Math.round((bytes / 1e9) * 10) / 10}`;

type Day = (d: Date) => string;

async function Readings() {
  // Read when asked for, not when the app is built.
  await connection();
  const reading = await readSystemPage({ db: getDb() });
  const { timeZone } = reading;
  const day: Day = (d) => formatChapterTime(d, timeZone, "MMM d");
  return (
    <div className="flex flex-col gap-4">
      <p className={cn("text-fg-muted", TYPE.small)}>
        {`Read when you opened this page, ${formatChapterTime(reading.readAt, timeZone, "h:mm a")}. `}
        <ReadAgain />
      </p>
      <NeedsLook reading={reading} day={day} />
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <Database reading={reading} day={day} />
        <Backups reading={reading} />
      </div>
      <Box id="usage" title="Usage elsewhere">
        {[
          ["PostHog", "Errors and recordings", "https://eu.posthog.com"],
          ["Vercel", "Hosting", "https://vercel.com/dashboard"],
        ].map(([name, note, href]) => (
          <a
            key={name}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-2 border-t border-border-muted px-4 py-3 first:border-t-0 hover:bg-control-hover"
          >
            <span>
              <span className={cn("block", TYPE.itemTitle)}>{name}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {note}
              </span>
            </span>
            <ExternalLink aria-hidden className="size-4 text-fg-muted" />
          </a>
        ))}
      </Box>
    </div>
  );
}

function NeedsLook({ reading, day }: { reading: SystemPage; day: Day }) {
  const { needsLook, database } = reading;
  if (needsLook.length === 0) {
    return (
      <p className={cn("text-fg-muted", TYPE.small)}>
        Everything is within its limit.
      </p>
    );
  }
  const items = needsLook.map((n) => {
    switch (n.kind) {
      case "compute-runs-out":
        return {
          href: "#database",
          text:
            database.read && database.hours.runsOutAt
              ? `Compute hours run out ${day(database.hours.runsOutAt)}`
              : "Compute hours run out",
        };
      case "backup-overdue":
        return { href: "#backups", text: "Backup overdue" };
      case "database-unreadable":
        return { href: "#database", text: "Couldn't read database hours" };
    }
  });
  const danger = needsLook.some((n) => n.kind !== "database-unreadable");
  return (
    <Flash variant={danger ? "danger" : "attention"}>
      <span className="font-semibold">
        {items.length === 1
          ? "1 thing needs a look"
          : `${items.length} things need a look`}
      </span>
      <ul className="mt-1 list-disc pl-5">
        {items.map((i) => (
          <li key={i.text}>
            <a href={i.href} className="text-link underline">
              {i.text}
            </a>
          </li>
        ))}
      </ul>
    </Flash>
  );
}

function Database({ reading, day }: { reading: SystemPage; day: Day }) {
  const { database } = reading;
  return (
    <Box id="database" title="Database" aside="Neon free plan">
      {!database.read ? (
        <>
          <MeterUnreadable
            name="Compute hours"
            service="Neon"
            action={<ReadAgain small label="Try again" />}
          />
          <MeterUnreadable
            name="Data transfer"
            service="Neon"
            action={<ReadAgain small label="Try again" />}
          />
        </>
      ) : (
        <>
          <HoursMeter
            hours={database.hours}
            day={day}
            timeZone={reading.timeZone}
          />
          <Meter
            name="Data transfer"
            figures={`${gb(database.transfer.usedBytes)} of ${gb(database.transfer.limitBytes)} GB`}
            spoken={`${gb(database.transfer.usedBytes)} of ${gb(database.transfer.limitBytes)} GB`}
            used={database.transfer.usedBytes}
            limit={database.transfer.limitBytes}
            note={`Resets ${day(database.hours.resetsAt)}`}
          />
        </>
      )}
    </Box>
  );
}

function HoursMeter({
  hours,
  day,
  timeZone,
}: {
  hours: Extract<SystemPage["database"], { read: true }>["hours"];
  day: Day;
  timeZone: string;
}) {
  const used = Math.round(hours.used * 10) / 10;
  const runsOut = hours.status === "runs-out-early" ? hours.runsOutAt : null;
  return (
    <Meter
      name="Compute hours"
      figures={`${used} of ${hours.limit} hours`}
      spoken={`${used} of ${hours.limit}`}
      used={hours.used}
      limit={hours.limit}
      runsOutEarly={runsOut !== null}
      note={
        runsOut
          ? `Runs out ${day(runsOut)} at this pace`
          : `Resets ${day(hours.resetsAt)}`
      }
      extra={
        runsOut && hours.paidCost !== null
          ? `The paid plan would cost about $${hours.paidCost.toFixed(2)} for the rest of ${formatChapterTime(runsOut, timeZone, "MMMM")}.`
          : undefined
      }
    />
  );
}

function Backups({ reading }: { reading: SystemPage }) {
  const { newestAt, hoursAgo, overdue } = reading.backups;
  return (
    <Box id="backups" title="Backups">
      <div className="flex items-center gap-3 px-4 py-4">
        <Archive aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <div className="min-w-0 flex-1">
          <p className={TYPE.itemTitle}>
            {newestAt
              ? `Last backup ${formatChapterTime(newestAt, reading.timeZone, "EEE, MMM d, h:mm a")}`
              : "No backup yet"}
          </p>
          {hoursAgo !== null && (
            <p
              className={cn(
                TYPE.small,
                overdue ? "font-semibold text-danger-fg" : "text-fg-muted",
              )}
            >
              {`${hoursAgo} hours ago`}
            </p>
          )}
        </div>
        {overdue && <StatusLabel variant="danger">Overdue</StatusLabel>}
      </div>
    </Box>
  );
}
