import { after, connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { askForHeldWork } from "@/server/google/status";
import { readFailedJobs, startSystemPage } from "@/server/system-page";
import { requireSystemPage } from "@/server/system-page-access";
import { Page } from "../_shell/page-frame";
import { FailedJobsBox, GoogleBox, JobsBox, PushBox } from "./broken";
import { GetStarted } from "./get-started";
import { Limits } from "./limits";
import { OpenErrors } from "./open-errors";
import { Problems } from "./problems";
import { CheckingProvider, CheckLine, Refresh } from "./read-again";
import { RecentChanges } from "./recent-changes";
import { box, Box } from "./system-box";

// The System page answers, in order: is anything broken, and what do I do?
// What could stop next? What changed last? Everything on it is read when the
// page opens or on Refresh, never in the background or on a timer, since a
// page left open would use up the limits it shows.
export const instant = false;

type Readings = ReturnType<typeof startSystemPage>;

export default async function SystemPage() {
  // Who may look is checked before anything is read.
  await requireSystemPage();
  // Read when asked for, not when the app is built.
  await connection();
  const db = getDb();
  const readings = startSystemPage({ db });
  const failedJobs = readFailedJobs(db);
  after(async () => {
    const google = await readings.google;
    if (google.read) await askForHeldWork(getDb(), google.accounts);
  });
  return (
    <CheckingProvider>
      <Page
        title="System"
        width="list"
        actions={<Refresh />}
        sub={
          <Suspense fallback="Checking now.">
            <Checked readings={readings} />
          </Suspense>
        }
      >
        <div className="flex flex-col gap-6">
          <Suspense fallback={<Loading />}>
            <Problems
              reading={readings.all}
              failedJobs={failedJobs}
              env={{
                NEON_PROJECT_ID: process.env.NEON_PROJECT_ID,
                GITHUB_APP_REPOSITORY: process.env.GITHUB_APP_REPOSITORY,
              }}
            />
          </Suspense>
          <Suspense>
            <GetStarted db={db} />
          </Suspense>
          {/* Each only while something in it is wrong, so nothing stands in
              for them while they're read. */}
          <Suspense>
            <GoogleBox readings={readings} />
          </Suspense>
          <Suspense>
            <JobsBox readings={readings} />
          </Suspense>
          <Suspense>
            <PushBox readings={readings} />
          </Suspense>
          <Suspense>
            <FailedJobsBox reading={failedJobs} readings={readings} />
          </Suspense>
          <Suspense>
            <OpenErrors db={db} timeZone={readings.timeZone} />
          </Suspense>
          {/* Two equal columns on desktop; one on phones and tablets. */}
          <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
            <Suspense
              fallback={
                <LimitsBox>
                  <Loading bare />
                </LimitsBox>
              }
            >
              <ReadLimits readings={readings} />
            </Suspense>
            <Suspense
              fallback={
                <Box id="recent-changes" title="Recent changes">
                  <Loading bare />
                </Box>
              }
            >
              <RecentChanges db={db} timeZone={readings.timeZone} />
            </Suspense>
          </div>
        </div>
      </Page>
    </CheckingProvider>
  );
}

function Loading({ bare = false }: { bare?: boolean }) {
  return (
    <div aria-busy className={bare ? undefined : box}>
      <SkeletonRows widths={[50, 40]} />
    </div>
  );
}

function LimitsBox({ children }: { children: ReactNode }) {
  return (
    <Box id="limits" title="Limits" aside="Closest first">
      {children}
    </Box>
  );
}

/**
 * The meters are sorted by how close each is, so they wait for every reading.
 * Until then the last numbers stand in their place, or a skeleton when there
 * are none yet, and the new ones replace them whole.
 */
async function ReadLimits({ readings }: { readings: Readings }) {
  const last = await readings.last;
  // With no earlier numbers to show while the new ones are read, the box waits
  // and arrives whole, so it has its content without JavaScript.
  if (!last) {
    const reading = await readings.all;
    return (
      <LimitsBox>
        <Limits reading={reading} />
      </LimitsBox>
    );
  }
  return (
    <LimitsBox>
      <Suspense fallback={<Limits reading={last} />}>
        <FreshLimits readings={readings} />
      </Suspense>
    </LimitsBox>
  );
}

async function FreshLimits({ readings }: { readings: Readings }) {
  return <Limits reading={await readings.all} />;
}

/** "Checked at 9:41 AM." and what it says of the last backup. */
async function Checked({ readings }: { readings: Readings }) {
  // Waits for every reading, so "Checking now." stands here until they're in.
  const [timeZone, backups] = await Promise.all([
    readings.timeZone,
    readings.backups,
    readings.all,
  ]);
  const at = (d: Date) => formatChapterTime(d, timeZone, "h:mm a");
  // The day the first backup runs, in the chapter's time zone.
  const firstDay = (d: Date) => {
    const day = formatChapterTime(d, timeZone, "yyyy-MM-dd");
    if (day === chapterToday(timeZone)) return "today";
    const next = formatChapterTime(
      new Date(d.getTime() - 24 * 60 * 60 * 1000),
      timeZone,
      "yyyy-MM-dd",
    );
    return next === chapterToday(timeZone)
      ? "tomorrow"
      : `on ${formatChapterTime(d, timeZone, "MMM d")}`;
  };
  // While a backup is overdue, Problems says so and the line leaves it out.
  const backup = !backups.read
    ? null
    : !backups.newestAt
      ? backups.firstAt &&
        `No backup yet: the first one runs ${firstDay(backups.firstAt)} at ${at(backups.firstAt)}.`
      : backups.overdue
        ? null
        : backups.hoursAgo === 0
          ? "Last backup less than an hour ago."
          : `Last backup ${backups.hoursAgo === 1 ? "1 hour" : `${backups.hoursAgo} hours`} ago.`;
  return (
    <CheckLine checkedAt={`Checked at ${at(readings.readAt)}.`}>
      {backup && ` ${backup}`}
    </CheckLine>
  );
}
