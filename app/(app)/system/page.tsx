import {
  Archive,
  BellRing,
  Calendar,
  CircleAlert,
  ExternalLink,
  Folder,
  Inbox,
  Mail,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { after, connection } from "next/server";
import { Suspense, type ComponentProps, type ReactNode } from "react";
import { Meter, MeterUnreadable } from "@/components/meter";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { missingSettings } from "@/server/google/client";
import { mayManageGoogle } from "@/server/google/guard";
import { askForHeldWork } from "@/server/google/status";
import type { GoogleAccount } from "@/server/google/tokens";
import {
  nextTryAt,
  sinceWhen,
  stoppedWords,
  whyEmailsPause,
} from "@/server/google/stopped-words";
import {
  ASK_SYSTEM_ADMIN,
  cannotBeUsed,
  CANT_SEND,
  GOOGLE_PAGE,
  NONE_WORKS,
  UNREADABLE,
  whatStops,
} from "@/server/google/warning";
import { getRequestAccess } from "@/server/request";
import { MESSAGE_LIMITS } from "@/server/messages/usage";
import { gigabytes, messageFigures } from "@/server/meter-alerts";
import {
  readFailedJobs,
  startSystemPage,
  storageFigures,
  type SystemPage,
} from "@/server/system-page";
import { Page } from "../_shell/page-frame";
import { TryNow } from "../_shell/try-now";
import { ReadAgain } from "./read-again";
import type { StopReason } from "@/server/stopped";
import { requireSystemPage } from "@/server/system-page-access";

// The System page: what each service HQ depends on has used, read when the
// page opens or on "Read again", never in the background.
export const instant = false;

const box = "overflow-hidden rounded-md border border-border-default bg-canvas";

export default function SystemPage() {
  return (
    <Page title="System" width="list">
      <Suspense fallback={<Loading />}>
        <Boxes />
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

type Readings = ReturnType<typeof startSystemPage>;

/**
 * A box that stands on a skeleton until its own service has answered. The
 * whole box is swapped, title and all: without JavaScript the answered one
 * shows at the end of the page, so it has to say what it is.
 */
function ReadBox({
  children,
  after,
  ...box
}: ComponentProps<typeof Box> & {
  /** Shown under the rows, before and after the answer. */
  after?: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <Box {...box}>
          <div aria-busy>
            <SkeletonRows widths={[50]} />
          </div>
          {after}
        </Box>
      }
    >
      <Box {...box}>
        {children}
        {after}
      </Box>
    </Suspense>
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
  aside?: ReactNode;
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

type Day = (d: Date) => string;

/** Who is looking: what they can fix differs. */
type Viewer = "system-admin" | "manages-google" | "reads";

async function Boxes() {
  // Who may look is checked here, before anything is read.
  const visit = await requireSystemPage("/system");
  // Read when asked for, not when the app is built.
  await connection();
  const readings = startSystemPage({ db: getDb() });
  const failedJobs = visit === "system-admin" ? readFailedJobs(getDb()) : null;
  after(async () => {
    const google = await readings.google;
    if (google.read) await askForHeldWork(getDb(), google.accounts);
  });
  const access = await getRequestAccess();
  // The system admin's login isn't a member's.
  const viewer: Viewer = !access
    ? "system-admin"
    : (await mayManageGoogle(getDb(), access))
      ? "manages-google"
      : "reads";
  const timeZone = await readings.timeZone;
  return (
    <div className="flex flex-col gap-4">
      <p id="read-at" className={cn("text-fg-muted", TYPE.small)}>
        {`Read when you opened this page, ${formatChapterTime(readings.readAt, timeZone, "h:mm a")}. `}
        <ReadAgain />
      </p>
      {/* Its own element: it has no loading state, so without one the boxes
          after it would be taken for its loading state without JavaScript. */}
      <div className="contents">
        <Suspense>
          <NeedsLook readings={readings} failedJobs={failedJobs} />
        </Suspense>
      </div>
      {/* One column in this order on phones; on wider screens they alternate. */}
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <ReadBox id="database" title="Database" aside="Neon free plan">
          <Database readings={readings} />
        </ReadBox>
        <ReadBox
          id="email"
          title="Email"
          aside="Gmail, through the sending account"
        >
          <Emails readings={readings} systemAdmin={viewer === "system-admin"} />
        </ReadBox>
        <ReadBox
          id="jobs"
          title="Background jobs"
          aside="Upstash QStash free plan"
        >
          <Jobs readings={readings} viewer={viewer} />
        </ReadBox>
        <ReadBox
          id="storage"
          title="File storage"
          aside={
            viewer === "system-admin" ? (
              <span className="flex items-center gap-2">
                Cloudflare R2 free plan
                <Link href="/system/files" className="text-link underline">
                  Stored files
                </Link>
              </span>
            ) : (
              "Cloudflare R2 free plan"
            )
          }
        >
          <Storage readings={readings} linksFiles={viewer === "system-admin"} />
        </ReadBox>
        <ReadBox
          id="google"
          title="Google connection"
          aside={
            viewer === "manages-google" && (
              <Link href={GOOGLE_PAGE} className="text-link underline">
                Google connection
              </Link>
            )
          }
        >
          {!readings.googleKeyWorks && (
            <div className="p-4">
              <Flash variant="danger">
                <p className="font-semibold">{NONE_WORKS}</p>
                <p>
                  {viewer === "system-admin" ? (
                    <>
                      <Setting>GOOGLE_TOKEN_ENCRYPTION_KEY</Setting> is missing
                      or wrong in HQ&apos;s settings on Vercel. Put back the
                      copy from the password manager, then redeploy. If
                      there&apos;s no copy, HQ&apos;s environment variables
                      guide says how to make a new one, and then an admin
                      reconnects each account.
                    </>
                  ) : (
                    ASK_SYSTEM_ADMIN
                  )}
                </p>
              </Flash>
            </div>
          )}
          <Google readings={readings} viewer={viewer} />
        </ReadBox>
        <ReadBox id="backups" title="Backups">
          <Backups readings={readings} />
        </ReadBox>
        {/* Nothing stands in for it: it isn't there while Messages is off. */}
        <Suspense>
          <MessagesBox readings={readings} viewer={viewer} />
        </Suspense>
        {/* Nothing to say while push goes out, so nothing stands in for it. */}
        <Suspense>
          <PushTrouble readings={readings} viewer={viewer} />
        </Suspense>
      </div>
      {failedJobs && (
        <ReadBox id="failed-jobs" title="Jobs that keep failing">
          <FailedJobs
            reading={failedJobs}
            timeZone={readings.timeZone}
            readAt={readings.readAt}
          />
        </ReadBox>
      )}
      <Box id="usage" title="Usage elsewhere">
        {[
          ["PostHog", "Errors and recordings", "https://us.posthog.com"],
          ["Vercel", "Hosting", "https://vercel.com/dashboard"],
        ].map(([name, note, href]) => (
          <a
            key={name}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-2 border-t border-border-muted px-4 py-3 focus-inside first:border-t-0 hover:bg-control-hover"
          >
            <span>
              <span className={cn("block", TYPE.itemTitle)}>{name}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {note}
              </span>
              {name === "PostHog" && (
                <Suspense>
                  <ErrorsRefused readings={readings} />
                </Suspense>
              )}
            </span>
            <ExternalLink aria-hidden className="size-4 text-fg-muted" />
          </a>
        ))}
      </Box>
    </div>
  );
}

/** Under PostHog's name: when it last threw an error away, while that's recent. */
async function ErrorsRefused({ readings }: { readings: Readings }) {
  const { errors, needsLook, timeZone } = await readings.all;
  if (!errors.read || !errors.refusedAt) return null;
  if (!needsLook.some((n) => n.kind === "errors-refused")) return null;
  return (
    <span className={cn("block text-attention-fg", TYPE.small)}>
      {`PostHog dropped an error report on ${formatChapterTime(errors.refusedAt, timeZone, "MMM d")}. The month's free amount was used up, so new ones may not reach it until its month starts again.`}
    </span>
  );
}

const hour = (d: Date, timeZone: string) =>
  formatChapterTime(d, timeZone, "h a");

type FailedReading = ReturnType<typeof readFailedJobs>;
type LookItem = { href: string; text: string; danger?: boolean };

/** What the summary says of the jobs that keep failing, if anything. */
function failingLine(failed: Awaited<FailedReading>): LookItem | null {
  const href = "#failed-jobs";
  if (!failed)
    return { href, text: "Couldn't read the jobs that keep failing" };
  if (failed.total === 0) return null;
  return {
    href,
    text:
      failed.total === 1
        ? "1 job keeps failing"
        : `${count(failed.total)} jobs keep failing`,
  };
}

async function NeedsLook({
  readings,
  failedJobs,
}: {
  readings: Readings;
  /** The system admin's only. */
  failedJobs: FailedReading | null;
}) {
  const [reading, failed] = await Promise.all([readings.all, failedJobs]);
  const failing = failedJobs && failingLine(failed);
  const { needsLook, database, emails, jobs, storage, push, errors, timeZone } =
    reading;
  if (needsLook.length === 0 && !failing) {
    return (
      <p className={cn("text-fg-muted", TYPE.small)}>
        Everything is within its limit.
      </p>
    );
  }
  // The wording for a count that couldn't be read is a placeholder, and so is
  // the used-up wording for anything but background jobs.
  const usedUp = (name: string, until: string) =>
    `${name} used up until ${until}`;
  const time = (d: Date) => formatChapterTime(d, timeZone, "h:mm a");
  const date = (d: Date) => formatChapterTime(d, timeZone, "MMM d");
  const items: LookItem[] = needsLook.map(({ kind }) => {
    switch (kind) {
      case "time-zone-unreadable":
        return {
          href: "#read-at",
          text: "Couldn't read the chapter's time zone, so times here are in UTC",
        };
      case "compute-runs-out":
        return {
          href: "#database",
          danger: true,
          text:
            database.read && database.hours.status === "limit-reached"
              ? usedUp("Compute hours", date(database.hours.resetsAt))
              : database.read && database.hours.runsOutAt
                ? `Compute hours run out ${date(database.hours.runsOutAt)}`
                : "Compute hours run out",
        };
      case "transfer-used-up":
        return {
          href: "#database",
          danger: true,
          text: database.read
            ? usedUp("Data transfer", date(database.hours.resetsAt))
            : "Data transfer used up",
        };
      case "transfer-runs-out":
        return {
          href: "#database",
          danger: true,
          text:
            database.read && database.transfer.runsOutAt
              ? `Data transfer runs out ${date(database.transfer.runsOutAt)}`
              : "Data transfer runs out",
        };
      case "database-unreadable":
        return { href: "#database", text: "Couldn't read database hours" };
      case "emails-held": {
        const at =
          emails.read &&
          emails.held &&
          nextTryAt(emails.held.nextTry, timeZone);
        return {
          href: "#email",
          text: at ? `Emails paused until ${at}` : "Emails paused",
        };
      }
      case "emails-run-out":
        return emails.read && emails.status === "limit-reached"
          ? { href: "#email", text: "Emails are near Gmail's limit" }
          : {
              href: "#email",
              danger: true,
              text:
                emails.read && emails.runsOutAt
                  ? `Emails run out around ${hour(emails.runsOutAt, timeZone)}`
                  : "Emails run out",
            };
      case "emails-unreadable":
        return { href: "#email", text: "Couldn't read emails sent" };
      case "jobs-run-out":
        return {
          href: "#jobs",
          danger: true,
          text:
            jobs.read && jobs.status === "limit-reached"
              ? usedUp("Background jobs", time(jobs.resetsAt))
              : jobs.read && jobs.runsOutAt
                ? `Background jobs run out around ${hour(jobs.runsOutAt, timeZone)}`
                : "Background jobs run out",
        };
      case "jobs-not-working":
        return {
          href: "#jobs",
          danger: true,
          text: "Background jobs not working",
        };
      case "sending-cant-send":
        return {
          href: "#google-sending",
          danger: true,
          text: "Sending account needs reconnecting",
        };
      case "sending-not-working":
        return {
          href: "#google-sending",
          danger: true,
          text: "Sending account not working",
        };
      case "calendar-not-working":
        return {
          href: "#google-calendar",
          danger: true,
          text: "Calendar account not working",
        };
      case "files-not-working":
        return {
          href: "#google-files",
          danger: true,
          text: "Files account not working",
        };
      case "calendar-paused":
        return { href: "#google-calendar", text: "Calendar changes paused" };
      case "jobs-unreadable":
        return { href: "#jobs", text: "Couldn't read jobs run" };
      case "storage-near-limit":
        return {
          href: "#storage",
          text: storage.read
            ? `File storage is ${percent(storage)}% used`
            : "File storage is nearly full",
        };
      case "storage-over-limit":
        return {
          href: "#storage",
          text: "File storage is over the free limit",
        };
      case "storage-unreadable":
        return { href: "#storage", text: "Couldn't read file storage" };
      case "google-not-working":
        return {
          href: "#google",
          danger: true,
          text: "Google accounts not working",
        };
      case "sending-disconnected":
        return {
          href: "#google-sending",
          danger: true,
          text: "Sending account disconnected",
        };
      case "sending-wrong-account":
        return {
          href: "#google-sending",
          danger: true,
          text: "Sending account connected as the wrong account",
        };
      case "calendar-disconnected":
        return {
          href: "#google-calendar",
          danger: true,
          text: "Calendar account disconnected",
        };
      case "calendar-wrong-account":
        return {
          href: "#google-calendar",
          danger: true,
          text: "Calendar account connected as the wrong account",
        };
      case "files-disconnected":
        return {
          href: "#google-files",
          danger: true,
          text: "Files account disconnected",
        };
      case "files-wrong-account":
        return {
          href: "#google-files",
          danger: true,
          text: "Files account connected as the wrong account",
        };
      case "google-unreadable":
        return { href: "#google", text: "Couldn't read the Google connection" };
      case "backup-overdue":
        return { href: "#backups", danger: true, text: "Backup overdue" };
      case "backups-unreadable":
        return { href: "#backups", text: "Couldn't read the last backup" };
      // Placeholder copy for both, not yet worded by the designer.
      case "messages-near-limit":
        return {
          href: "#messages",
          text: "Messages is near a daily or storage limit",
        };
      case "messages-unreadable":
        return { href: "#messages", text: "Couldn't read what Messages used" };
      case "push-refused":
        return {
          href: "#push",
          danger: true,
          text: "Push notifications not working",
        };
      case "push-other-key":
        return {
          href: "#push",
          danger: push.read && push.devices === 0,
          text: push.read
            ? `Push is off on ${plural(push.otherKey, "device")} since its key changed`
            : "Push is off on some devices since its key changed",
        };
      case "errors-refused":
        return {
          href: "#usage",
          text:
            errors.read && errors.refusedAt
              ? `PostHog dropped an error report on ${date(errors.refusedAt)}`
              : "PostHog dropped an error report",
        };
      case "errors-unreadable":
        return {
          href: "#usage",
          text: "Couldn't read whether PostHog dropped error reports",
        };
    }
  });
  if (failing) {
    // In the boxes' order: only the errors' line is about a later one.
    const later = needsLook.findIndex(({ kind }) => kind.startsWith("errors-"));
    items.splice(later === -1 ? items.length : later, 0, failing);
  }
  return (
    <Flash variant={items.some((i) => i.danger) ? "danger" : "attention"}>
      <span className="font-semibold">
        {items.length === 1
          ? "1 thing needs a look"
          : `${items.length} things need a look`}
      </span>
      <ul className="mt-1 list-disc pl-5">
        {items.map((i) => (
          <li key={i.text}>
            <a
              href={i.href}
              className="inline-block py-0.5 align-top text-link underline"
            >
              {i.text}
            </a>
          </li>
        ))}
      </ul>
    </Flash>
  );
}

function Unreadable({ name, service }: { name: string; service: string }) {
  return (
    <MeterUnreadable
      name={name}
      service={service}
      action={<ReadAgain small label="Try again" />}
    />
  );
}

async function Database({ readings }: { readings: Readings }) {
  const database = await readings.database;
  const timeZone = await readings.timeZone;
  if (!database.read) {
    return (
      <>
        <Unreadable name="Compute hours" service="Neon" />
        <Unreadable name="Data transfer" service="Neon" />
      </>
    );
  }
  const day: Day = (d) => formatChapterTime(d, timeZone, "MMM d");
  const transferUsedUp = database.transfer.status === "limit-reached";
  const transferRunsOut =
    database.transfer.status === "runs-out-early"
      ? database.transfer.runsOutAt
      : null;
  const transfer = `${gigabytes(database.transfer.usedBytes)} of ${gigabytes(database.transfer.limitBytes)} GB`;
  return (
    <>
      <HoursMeter hours={database.hours} day={day} timeZone={timeZone} />
      <Meter
        limitReached={transferUsedUp}
        runsOutEarly={transferRunsOut !== null}
        name="Data transfer"
        figures={transfer}
        spoken={transfer}
        used={database.transfer.usedBytes}
        limit={database.transfer.limitBytes}
        note={
          transferRunsOut
            ? `Runs out ${day(transferRunsOut)} at this pace`
            : `${transferUsedUp ? "Back" : "Resets"} ${day(database.hours.resetsAt)}`
        }
      />
    </>
  );
}

const count = (n: number) => n.toLocaleString("en-US");

function DailyMeter({
  name,
  reading,
  note,
  back,
  timeZone,
}: {
  name: string;
  reading: {
    used: number;
    limit: number;
    status: "within-limit" | "runs-out-early" | "limit-reached";
    runsOutAt: Date | null;
  };
  note: string;
  /** When it's back once the limit is reached. */
  back: string;
  timeZone: string;
}) {
  const { used, limit, status, runsOutAt } = reading;
  const reached = status === "limit-reached";
  const figures = `${count(used)} of ${count(limit)}`;
  return (
    <Meter
      name={name}
      figures={figures}
      spoken={figures}
      used={used}
      limit={limit}
      runsOutEarly={status === "runs-out-early"}
      limitReached={reached}
      note={
        reached
          ? back
          : runsOutAt
            ? `Runs out around ${hour(runsOutAt, timeZone)} at this pace`
            : note
      }
    />
  );
}

async function Emails({
  readings,
  systemAdmin,
}: {
  readings: Readings;
  systemAdmin: boolean;
}) {
  const emails = await readings.emails;
  if (!emails.read) {
    return <Unreadable name="Emails sent today" service="Gmail" />;
  }
  const timeZone = await readings.timeZone;
  const figures = `${count(emails.used)} of ${count(emails.limit)}`;
  const meter = {
    name: "Emails sent today",
    figures,
    spoken: figures,
    used: emails.used,
    limit: emails.limit,
  };
  // Only Gmail's answer stops email, never HQ's own count.
  if (emails.held) {
    const at = nextTryAt(emails.held.nextTry, timeZone);
    return (
      <Meter
        {...meter}
        paused
        note={at ? `HQ tries again at ${at}` : "HQ is trying again now"}
        extra={
          emails.held.kind === "project"
            ? `${whyEmailsPause(emails.held)} ${systemAdmin ? "You" : "The system admin"} can raise it there.`
            : whyEmailsPause(emails.held)
        }
      />
    );
  }
  if (emails.status === "limit-reached") {
    return <Meter {...meter} nearLimit note="Gmail can stop at any time" />;
  }
  return (
    <DailyMeter
      name="Emails sent today"
      reading={emails}
      note="Counted since midnight"
      back="Back at midnight"
      timeZone={timeZone}
    />
  );
}

async function Jobs({
  readings,
  viewer,
}: {
  readings: Readings;
  viewer: Viewer;
}) {
  const jobs = await readings.jobs;
  if (!jobs.read) {
    return <Unreadable name="Jobs run today" service="QStash" />;
  }
  const timeZone = await readings.timeZone;
  const resets = formatChapterTime(jobs.resetsAt, timeZone, "h:mm a");
  if (jobs.stopped) {
    const { since, waiting } = jobs.stopped;
    const figures = `${count(jobs.used)} of ${count(jobs.limit)}`;
    return (
      <Meter
        name="Jobs run today"
        figures={figures}
        spoken={figures}
        used={jobs.used}
        limit={jobs.limit}
        notWorking
        note={`Resets at ${resets}`}
        extra={
          <div className="flex flex-col items-start gap-2">
            <p>
              {`Upstash has refused HQ's token since ${sinceWhen(since, timeZone)}. What people do in HQ still goes out at once. Reminders, waiting-list offers that run out and second tries wait until someone next saves something in HQ, or until 6:00 AM.`}
              {waiting > 0 && (
                <>
                  {" "}
                  <span className="font-semibold text-danger-fg">
                    {waiting === 1
                      ? "1 job is waiting."
                      : `${count(waiting)} jobs are waiting.`}
                  </span>
                </>
              )}
            </p>
            <p>
              {viewer === "system-admin" ? (
                <>
                  <Setting>QSTASH_TOKEN</Setting> is missing or wrong in
                  HQ&apos;s settings on Vercel. Copy it again from Upstash, then
                  redeploy.
                </>
              ) : (
                "A setting HQ needs is missing or wrong, and only the system admin can fix it."
              )}
            </p>
            {viewer !== "reads" && <TryNow service="jobs" />}
          </div>
        }
      />
    );
  }
  return (
    <DailyMeter
      name="Jobs run today"
      reading={jobs}
      note={`Resets at ${resets}`}
      back={`Back at ${resets}`}
      timeZone={timeZone}
    />
  );
}

/** A setting's name, for the system admin. */
const Setting = ({ children }: { children: string }) => (
  <span className="font-mono wrap-anywhere">{children}</span>
);

const percent = (s: { usedBytes: number; limitBytes: number }) =>
  Math.floor((s.usedBytes / s.limitBytes) * 100);

async function Storage({
  readings,
  linksFiles,
}: {
  readings: Readings;
  /** The system admin can open Stored files; others see the count only. */
  linksFiles: boolean;
}) {
  const [storage, unrecorded] = await Promise.all([
    readings.storage,
    readings.unrecordedFiles,
  ]);
  if (!storage.read) {
    return <Unreadable name="Files stored" service="Cloudflare" />;
  }
  const over = storage.status === "over-limit";
  const near = storage.status === "near-limit";
  const figures = storageFigures(storage.usedBytes);
  const missing = unrecorded
    ? `${count(unrecorded)} ${unrecorded === 1 ? "file" : "files"} in R2 that HQ has no record of`
    : "Couldn't check for files in R2 that HQ has no record of.";
  return (
    <>
      <Meter
        name="Files stored"
        figures={figures}
        spoken={figures}
        used={storage.usedBytes}
        limit={storage.limitBytes}
        nearLimit={near}
        overLimit={over}
        note={near || over ? `${percent(storage)}% used` : "No monthly reset"}
        extra={
          near || over
            ? "Past 10 GB, R2 charges about $0.015 per GB a month."
            : undefined
        }
      />
      {unrecorded !== 0 && (
        <p
          className={cn(
            "border-t border-border-muted px-4 py-3 text-attention-fg",
            TYPE.small,
          )}
        >
          {linksFiles && unrecorded ? (
            <Link href="/system/files?status=no-record" className="underline">
              {missing}
            </Link>
          ) : (
            missing
          )}
        </p>
      )}
    </>
  );
}

const ACCOUNTS: {
  id: GoogleAccount;
  label: string;
  Icon: LucideIcon;
}[] = [
  { id: "sending", label: "Sending account", Icon: Mail },
  { id: "calendar", label: "Calendar account", Icon: Calendar },
  { id: "files", label: "Files account", Icon: Folder },
];

const plural = (n: number, one: string) =>
  `${count(n)} ${one}${n === 1 ? "" : "s"}`;

function Row({
  id,
  Icon,
  title,
  label,
  children,
}: {
  id: string;
  Icon: LucideIcon;
  title: string;
  label?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className="flex items-start gap-3 border-t border-border-muted px-4 py-3 first:border-t-0"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <p className={TYPE.itemTitle}>{title}</p>
        <div className={cn("text-fg-muted", TYPE.small)}>{children}</div>
      </div>
      {label}
    </div>
  );
}

/** What only the system admin can put right about HQ's own sign-in details. */
function ClientStopped({ stop, since }: { stop: StopReason; since: string }) {
  if (stop === "deleted") {
    return `Google says HQ's sign-in client was deleted. HQ has been refused since ${since}. It can be restored in Google Cloud for 30 days after it was deleted. Later than that, HQ needs a new one, and then an admin reconnects each account.`;
  }
  if (stop === "missing") {
    const [one, other] = missingSettings();
    return (
      <>
        <Setting>{one ?? ""}</Setting>
        {other && (
          <>
            {" "}
            and <Setting>{other}</Setting>
          </>
        )}
        {other
          ? " are missing in HQ's settings on Vercel. Put them back, then redeploy. HQ's environment variables guide says where to find both."
          : " is missing in HQ's settings on Vercel. Put it back, then redeploy. HQ's environment variables guide says where to find it."}
      </>
    );
  }
  // Google doesn't say which of the two it refuses.
  return (
    <>
      {`Google has refused HQ's sign-in details since ${since}. `}
      <Setting>GOOGLE_INTERNAL_CLIENT_ID</Setting> or{" "}
      <Setting>GOOGLE_INTERNAL_CLIENT_SECRET</Setting> is wrong in HQ&apos;s
      settings on Vercel. Put the right one back, then redeploy. HQ&apos;s
      environment variables guide says where to find both.
    </>
  );
}

async function Google({
  readings,
  viewer,
}: {
  readings: Readings;
  viewer: Viewer;
}) {
  const google = await readings.google;
  if (!google.read) {
    return <Unreadable name="Google accounts" service="Google" />;
  }
  const timeZone = await readings.timeZone;
  const { emails, calendarChanges, oldestAt } = google.waiting;
  const held = [
    emails > 0 && plural(emails, "email"),
    calendarChanges > 0 && plural(calendarChanges, "calendar change"),
  ]
    .filter(Boolean)
    .join(", ");
  const accounts = Object.values(google.accounts);
  const client = accounts.find((a) => a.stopped?.service === "client")?.stopped;
  // Not where the only trouble is one that reconnecting can't help.
  const reconnecting =
    viewer === "system-admin" &&
    readings.googleKeyWorks &&
    !client &&
    (accounts.every((a) => !a.stopped) ||
      accounts.some((a) => cannotBeUsed(a.state) && a.state !== "refused"));
  return (
    <>
      {client && readings.googleKeyWorks && (
        <div className="p-4">
          <Flash
            variant="danger"
            action={viewer !== "reads" && <TryNow service="client" />}
          >
            <p className="font-semibold">{NONE_WORKS}</p>
            <p>
              {viewer === "system-admin" ? (
                <ClientStopped
                  stop={client.reason}
                  since={sinceWhen(client.since, timeZone)}
                />
              ) : (
                ASK_SYSTEM_ADMIN
              )}
            </p>
          </Flash>
        </div>
      )}
      {ACCOUNTS.map(({ id, label, Icon }) => {
        const a = google.accounts[id];
        const words =
          a.stopped &&
          a.state !== "not-working" &&
          stoppedWords(a.stopped, {
            timeZone,
            systemAdmin: viewer === "system-admin",
          });
        const stops = whatStops(a);
        return (
          <Row
            key={id}
            id={`google-${id}`}
            Icon={Icon}
            title={label}
            label={
              words ? (
                <StatusLabel
                  variant={words.label === "Paused" ? "attention" : "danger"}
                >
                  {words.label}
                </StatusLabel>
              ) : a.state === "connected" && a.cantSend ? (
                <StatusLabel variant="danger">Needs reconnecting</StatusLabel>
              ) : a.state === "connected" && a.missingAccess ? (
                <StatusLabel variant="attention">
                  Needs reconnecting
                </StatusLabel>
              ) : a.state === "connected" ? (
                <StatusLabel variant="success">Connected</StatusLabel>
              ) : a.state === "broken" || a.state === "unreadable" ? (
                <StatusLabel variant="danger">Disconnected</StatusLabel>
              ) : a.state === "not-working" ? (
                <StatusLabel variant="danger">Not working</StatusLabel>
              ) : a.state === "wrong-account" ? (
                <StatusLabel variant="danger">Wrong account</StatusLabel>
              ) : (
                <StatusLabel>
                  {a.address ? "Not connected" : "Not set up"}
                </StatusLabel>
              )
            }
          >
            <p className="truncate">{a.address ?? "No address yet."}</p>
            {words && (
              <>
                <p>
                  {words.line}
                  {stops && (
                    <>
                      {" "}
                      <span
                        className={cn(
                          "font-semibold",
                          words.label === "Paused"
                            ? "text-attention-fg"
                            : "text-danger-fg",
                        )}
                      >
                        {stops}
                      </span>
                    </>
                  )}
                </p>
                {words.help && <p>{words.help}</p>}
                {words.canTry && viewer !== "reads" && (
                  <div className="mt-2">
                    <TryNow service={id} />
                  </div>
                )}
              </>
            )}
            {a.state === "connected" && a.cantSend && (
              <p>
                {CANT_SEND}
                {stops && (
                  <span className="font-semibold text-danger-fg"> {stops}</span>
                )}
              </p>
            )}
            {a.state === "unreadable" && <p>{UNREADABLE}</p>}
            {a.state === "broken" && a.brokenAt && (
              <p>
                {`Google ended HQ's access on ${formatChapterTime(a.brokenAt, timeZone, "MMM d 'at' h:mm a")}.`}
              </p>
            )}
          </Row>
        );
      })}
      <Row id="google-waiting" Icon={Inbox} title="Waiting to go out">
        <p>
          {held && oldestAt
            ? `${held} · oldest from ${formatChapterTime(oldestAt, timeZone, "MMM d, h:mm a")}`
            : "Nothing waiting"}
        </p>
      </Row>
      {reconnecting && (
        <p
          className={cn(
            "border-t border-border-muted px-4 py-3 text-fg-muted",
            TYPE.small,
          )}
        >
          An admin reconnects it in Settings › Google connection.
        </p>
      )}
    </>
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
  const reached = hours.status === "limit-reached";
  const runsOut = hours.status === "runs-out-early" ? hours.runsOutAt : null;
  return (
    <Meter
      name="Compute hours"
      figures={`${used} of ${hours.limit} hours`}
      spoken={`${used} of ${hours.limit}`}
      used={hours.used}
      limit={hours.limit}
      runsOutEarly={runsOut !== null}
      limitReached={reached}
      note={
        runsOut
          ? `Runs out ${day(runsOut)} at this pace`
          : `${reached ? "Back" : "Resets"} ${day(hours.resetsAt)}`
      }
      extra={
        runsOut && hours.paidCost !== null
          ? `The paid plan would cost about $${hours.paidCost.toFixed(2)} for the rest of ${formatChapterTime(runsOut, timeZone, "MMMM")}.`
          : undefined
      }
    />
  );
}

/** The browsers behind each push service, by its maker. */
const PUSH_BROWSERS: Record<string, string> = {
  Apple: "iPhones, iPads and Safari",
  Google: "Chrome and most Android browsers",
  Mozilla: "Firefox",
  Microsoft: "Edge",
};

/** What to do about the rows above it. */
function LastRow({ children }: { children: ReactNode }) {
  return (
    <p
      className={cn(
        "border-t border-border-muted px-4 py-3 text-fg-muted",
        TYPE.small,
      )}
    >
      {children}
    </p>
  );
}

/** Why push isn't going out, while it isn't. */
async function PushTrouble({
  readings,
  viewer,
}: {
  readings: Readings;
  viewer: "system-admin" | "manages-google" | "reads";
}) {
  const push = await readings.push;
  if (!push.read) return null;
  const { keysWrong, refused, devices, otherKey } = push;
  const stopped = keysWrong || refused.length > 0;
  if (!stopped && otherKey === 0) return null;
  const timeZone = await readings.timeZone;
  const setting = (name: string) => (
    <span className="font-mono wrap-anywhere">{name}</span>
  );
  const notWorking = <StatusLabel variant="danger">Not working</StatusLabel>;
  return (
    <Box id="push" title="Push notifications">
      {keysWrong ? (
        <Row
          id="push-keys"
          Icon={BellRing}
          title="Every device"
          label={notWorking}
        >
          <p>
            HQ&apos;s two push keys are wrong or don&apos;t belong together, so
            nobody gets push.
          </p>
        </Row>
      ) : (
        refused.map(({ maker, since }) => (
          <Row
            key={maker}
            id={`push-${maker.toLowerCase()}`}
            Icon={BellRing}
            title={maker}
            label={notWorking}
          >
            {PUSH_BROWSERS[maker] && <p>{PUSH_BROWSERS[maker]}</p>}
            <p>
              {`${maker} has refused HQ's push key since ${formatChapterTime(since, timeZone, "MMM d 'at' h:mm a")}, so these devices get no push.`}
            </p>
          </Row>
        ))
      )}
      {stopped && (
        <LastRow>
          {viewer === "system-admin" ? (
            <>
              {setting("VAPID_PUBLIC_KEY")} and {setting("VAPID_PRIVATE_KEY")}{" "}
              in HQ&apos;s settings on Vercel have to be from the same pair. Put
              back both copies from the password manager, then redeploy.
              {!keysWrong && " This goes away once a push gets through."}
            </>
          ) : (
            "A setting HQ needs is missing or wrong, and only the system admin can fix it."
          )}
        </LastRow>
      )}
      {otherKey > 0 && (
        <>
          <Row
            id="push-other-key"
            Icon={BellRing}
            title={plural(otherKey, "device")}
            label={devices === 0 ? notWorking : <StatusLabel>Off</StatusLabel>}
          >
            <p>They turned push on with another key, so push is off there.</p>
          </Row>
          <LastRow>
            {viewer === "system-admin"
              ? "If HQ's push key wasn't meant to change, put back both copies from the password manager, then redeploy, and they get push again. If it was, each member turns push on again in Settings, under Notifications."
              : "If that was on purpose, each member turns push on again in Settings, under Notifications. If not, ask the system admin to open this page."}
          </LastRow>
        </>
      )}
    </Box>
  );
}

/** What a row says of its error, which is only "…" when none of it may show. */
function lastError(error: string | null): string {
  if (!error) return "No error was saved.";
  return error === "…"
    ? "Its error isn't shown, because it may say something private."
    : `Last error: ${error}`;
}

/** Work that failed so often that only the daily sweep still tries it. */
async function FailedJobs({
  reading,
  timeZone: zone,
  readAt,
}: {
  reading: FailedReading;
  timeZone: Readings["timeZone"];
  readAt: Date;
}) {
  const [failed, timeZone] = await Promise.all([reading, zone]);
  if (!failed) {
    return <Unreadable name="Jobs that keep failing" service="HQ's database" />;
  }
  if (failed.total === 0) {
    return (
      <p className={cn("px-4 py-4 text-fg-muted", TYPE.small)}>
        No jobs keep failing.
      </p>
    );
  }
  const year = (d: Date) => formatChapterTime(d, timeZone, "yyyy");
  const queued = (d: Date) =>
    formatChapterTime(
      d,
      timeZone,
      year(d) === year(readAt)
        ? "MMM d 'at' h:mm a"
        : "MMM d, yyyy 'at' h:mm a",
    );
  const more = failed.total - failed.jobs.length;
  return (
    <>
      <ul>
        {failed.jobs.map(({ id, kind, queuedAt, failures, error }) => (
          <li
            key={id}
            className="border-t border-border-muted first:border-t-0"
          >
            <Row id={`job-${id}`} Icon={CircleAlert} title={kind}>
              <p>{`Queued ${queued(queuedAt)} · Failed ${plural(failures, "time")}`}</p>
              <p className="wrap-anywhere">{lastError(error)}</p>
            </Row>
          </li>
        ))}
      </ul>
      {more > 0 && <LastRow>{`And ${count(more)} more.`}</LastRow>}
      <LastRow>
        HQ tries each one again every morning. One that goes through leaves this
        list.
      </LastRow>
    </>
  );
}

async function Backups({ readings }: { readings: Readings }) {
  const backups = await readings.backups;
  if (!backups.read) {
    return <Unreadable name="Last backup" service="HQ's database" />;
  }
  const { newestAt, hoursAgo, overdue } = backups;
  const timeZone = await readings.timeZone;
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-4">
      <Archive aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <div className="min-w-20 flex-1">
        <p className={TYPE.itemTitle}>
          {newestAt
            ? `Last backup ${formatChapterTime(newestAt, timeZone, "EEE, MMM d, h:mm a")}`
            : "No backup yet"}
        </p>
        {hoursAgo !== null && (
          <p
            className={cn(
              TYPE.small,
              overdue ? "font-semibold text-danger-fg" : "text-fg-muted",
            )}
          >
            {plural(hoursAgo, "hour")} ago
          </p>
        )}
      </div>
      {overdue && <StatusLabel variant="danger">Overdue</StatusLabel>}
    </div>
  );
}

/**
 * What Messages used of Cloudflare's free plan, as the daily sweep read it.
 * Placeholder copy and layout, not yet worded by the designer.
 */
async function MessagesBox({
  readings,
  viewer,
}: {
  readings: Readings;
  viewer: Viewer;
}) {
  const usage = await readings.messages;
  if (!usage) return null;
  const line = "px-4 py-4 text-fg-muted";
  return (
    <Box id="messages" title="Messages" aside="Cloudflare Workers free plan">
      {usage.read ? (
        usage.limits.map(({ name, used, limit, status }) => {
          const { label } = MESSAGE_LIMITS[name];
          if (used === null) {
            return (
              <MeterUnreadable
                key={name}
                name={label}
                service="Cloudflare"
                action={
                  <p className={cn("text-fg-muted", TYPE.small)}>
                    HQ asks again tomorrow morning.
                  </p>
                }
              />
            );
          }
          const figures = messageFigures(name, used);
          return (
            <Meter
              key={name}
              name={label}
              figures={figures}
              spoken={figures}
              used={used}
              limit={limit}
              nearLimit={status === "near-limit"}
              limitReached={status === "limit-reached"}
              note={
                name === "stored"
                  ? "No daily reset"
                  : `Counted for ${formatChapterTime(new Date(usage.day), "UTC", "MMM d")}`
              }
            />
          );
        })
      ) : usage.why === "not-set-up" ? (
        <div className={line}>
          <p>HQ can&apos;t read Cloudflare&apos;s numbers yet.</p>
          <p className={cn("mt-1", TYPE.small)}>
            {viewer === "system-admin" ? (
              <>
                It needs <Setting>CLOUDFLARE_ANALYTICS_TOKEN</Setting> in
                HQ&apos;s settings on Vercel, then a redeploy. Messages works
                without it.
              </>
            ) : (
              "Only the system admin can set that up. Messages works without it."
            )}
          </p>
        </div>
      ) : (
        <p className={line}>
          {usage.why === "not-yet"
            ? "The first numbers come with the next morning's check."
            : "HQ couldn't read Cloudflare's numbers. It asks again every morning."}
        </p>
      )}
    </Box>
  );
}
